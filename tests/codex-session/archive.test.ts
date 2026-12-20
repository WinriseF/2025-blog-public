import { expect, it } from 'vitest'
import {
	scanSessionCompression,
	conversation,
	prepare,
	type CachedEdit,
	compareMedia,
	defaults,
	presetPlan,
	setMedia,
	choose,
	gzip,
	openSessionFile,
	sourceProgress,
	breakdown
} from '@winrisef/codex-session/audit'

const photo = 'data:image/png;base64,' + 'X'.repeat(100000)
const image = { type: 'input_image', image_url: photo }
const sample = [
	{ type: 'session_meta', payload: { id: 'a' } },
	{ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '说明' }, image, image] } },
	{ type: 'response_item', payload: { type: 'function_call_output', call_id: 'run', output: [{ type: 'input_text', text: '输出'.repeat(30000) }, image] } },
	{ type: 'compacted', payload: { message: '摘要', replacement_history: [image] } },
	{ type: 'event_msg', payload: { type: 'image_generation_end', result: 'A'.repeat(150000) } },
	{ type: 'event_msg', payload: { type: 'mcp_tool_call_end', result: { content: [{ type: 'image', mimeType: 'image/webp', data: 'A'.repeat(50000) }] } } },
	{ type: 'event_msg', payload: { type: 'user_message', message: '本地路径', local_images: ['/private/example.jpg', 'https://example.test/remote.jpg'] } }
]
const file = new File([sample.map(r => JSON.stringify(r)).join('\n')], 'images.jsonl')

it('审计清理透传元数据时保留其中的附件', async () => {
	const payload = { type: 'message', role: 'user', content: '说明', internal_chat_message_metadata_passthrough: { image } }
	const source = new File([JSON.stringify({ type: 'response_item', payload })], 'metadata.jsonl')
	const scan = await scanSessionCompression(source)
	expect(scan.rows[0].actions).not.toContain('internal-metadata')
	expect(scan.rows[0].media).toHaveLength(1)
})

it('图片按实际存储份数计入文件，原始内容无重复计量，单张保留优先于历史清理', async () => {
	const scan = await scanSessionCompression(file)
	const { rows } = scan
	const stats = breakdown(rows, file.size)
	expect(stats.count).toBe(6)
	expect(Object.values(stats.bytes).reduce((n, v) => n + v, 0)).toBe(file.size)
	const keep = new Map<number, number[]>()
	const plan = presetPlan(rows, 'audit')
	expect((await prepare(file, scan, { keep, plan, options: defaults })).blob).toBe(file)
	const edits = { plan: presetPlan(rows, 'deep'), options: defaults, keep }
	const cache = new Map<number, CachedEdit>()
	const signal = new AbortController().signal
	const compact = await prepare(file, scan, edits, cache)
	expect(compact.report.outputBytes).toBe(compact.blob.size)
	expect(compact.blob.size).toBeLessThan(70000)
	expect(await compact.blob.text()).not.toContain(photo)
	expect(await compareMedia(file, rows, edits, cache, signal, new File([compact.blob], file.name))).toMatchObject({ before: '6', after: '0' })
	setMedia(edits.plan, keep, rows[1], [1], true)
	setMedia(edits.plan, keep, rows[3], [0], true)
	const next = await prepare(file, scan, edits, cache)
	const text = await next.blob.text()
	expect(text.split(photo)).toHaveLength(3)
	expect(text).toContain('说明')
	expect(text).toContain('replacement_history')
	expect(text).toContain('/private/example.jpg')
	expect(text).toContain('remote.jpg')
	expect(await compareMedia(file, rows, edits, cache, signal, new File([next.blob], file.name))).toMatchObject({ before: '6', after: '2' })
	cache.set(2, { key: 'bad', body: null })
	await expect(compareMedia(file, rows, edits, cache, signal)).rejects.toThrow('附件')
})

it('导出校验读取实际副本，拒绝未编辑行中被替换的附件', async () => {
	const { rows } = await scanSessionCompression(file)
	const edits = { plan: presetPlan(rows, 'audit'), options: defaults, keep: new Map() }
	const output = new File([(await file.text()).replace('base64,X', 'base64,Y')], file.name)
	await expect(compareMedia(file, rows, edits, new Map(), new AbortController().signal, output)).rejects.toThrow('未编辑附件记录发生变化')
})

it('单条删除与字段操作互斥，取消后恢复原始字节', async () => {
	const scan = await scanSessionCompression(file)
	const { rows } = scan
	const plan = presetPlan(rows, 'custom')
	choose(plan, rows[1], 'inline-media', true)
	choose(plan, rows[1], 'conversation-user', true)
	expect(plan.get(2)).toEqual(['conversation-user'])
	choose(plan, rows[1], 'inline-media', true)
	expect(plan.get(2)).toEqual(['inline-media'])
	choose(plan, rows[1], 'inline-media', false)
	expect((await prepare(file, scan, { plan, keep: new Map(), options: defaults })).blob).toBe(file)
})
it('Gzip 逐字节往返，原件不被精简', async () => {
	const packed = await gzip(file)
	const source = new File([packed], 'images.jsonl.gz')
	const restored = await openSessionFile(source)
	expect(sourceProgress(source, restored, restored.size / 2)).toBe(Math.floor(source.size / 2))
	expect(sourceProgress(source, restored, restored.size)).toBe(source.size)
	expect(restored.name).toBe('images.jsonl')
	expect(await restored.text()).toBe(await file.text())
})

it('取消归档时停止 Gzip 和 Markdown 生成', async () => {
	const controller = new AbortController()
	const { signal } = controller
	const ref = { line: 1, byteStart: 0, byteEnd: 0 }
	controller.abort()
	await expect(gzip(file, signal)).rejects.toMatchObject({ name: 'AbortError' })
	await expect(conversation(file, [{ id: '1', turn: 1, kind: 'user', refs: [ref], preview: '' }], signal)).rejects.toMatchObject({ name: 'AbortError' })
})

it('从历史中恢复单张时，其他附件仍然移除', async () => {
	const history = { type: 'compacted', payload: { replacement_history: [image, image] } }
	const source = new File([JSON.stringify(history)], 'history.jsonl')
	const scan = await scanSessionCompression(source)
	const row = scan.rows[0]
	const plan = presetPlan([row], 'custom')
	const keep = new Map<number, number[]>()
	choose(plan, row, 'compaction-history', true)
	setMedia(plan, keep, row, [0], true)
	const prepared = await prepare(source, scan, { plan, keep, options: defaults })
	const text = await prepared.blob.text()
	expect(text.split(photo)).toHaveLength(2)
	expect(text).toContain('内嵌媒体已裁剪')
})

it('混排正文独立脱敏，图片不变，对话导出不携带图片数据', async () => {
	const secret = 'sk-' + 'A'.repeat(25)
	const msg = { type: 'event_msg', payload: { type: 'user_message', message: secret + ' ' + photo + ' ' + secret } }
	const source = new File([JSON.stringify(msg)], 'mixed.jsonl')
	const scan = await scanSessionCompression(source)
	const row = scan.rows[0]
	const plan = presetPlan([row], 'custom')
	choose(plan, row, 'redact', true)
	const prepared = await prepare(source, scan, { plan, keep: new Map(), options: defaults })
	const text = await prepared.blob.text()
	expect(text).not.toContain(secret)
	expect(text).toContain(photo)
	const md = await conversation(source, [{ id: row.id, turn: 1, kind: 'user', refs: [row.ref], preview: '' }])
	expect(await md.text()).not.toContain(photo)
})
