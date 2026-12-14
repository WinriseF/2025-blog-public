import { expect, it } from 'vitest'
import { prepare } from '../../src/lib/codex-session/archive/export'
import { defaults, presetPlan } from '../../src/lib/codex-session/archive/rules'
import { scanSessionCompression } from '../../src/lib/codex-session/archive/scan'
import { compareAudit } from '../../src/lib/codex-session/archive/validation'
import { readJsonlFile } from '../../src/lib/codex-session/jsonl-reader'
import { parseCodexSession } from '../../src/lib/codex-session/parser'
import { projectDetailRecord } from '../../src/lib/codex-session/summary-parser'

const message = (extra = {}, role = 'user') => ({ type: 'response_item', payload: { type: 'message', role, content: '继续', ...extra } })
const mirror = (extra = {}, type = 'user_message') => ({ type: 'event_msg', payload: { type, message: '继续', ...extra } })
const call = (extra = {}) => ({ type: 'response_item', payload: { type: 'function_call', name: 'read_file', arguments: '{}', ...extra } })
const metadata = { internal_chat_message_metadata_passthrough: { trace: 'x' } }

function file(records: unknown[]) {
	return new File([records.map(r => JSON.stringify(r)).join('\n')], 'test.jsonl')
}

async function parse(source: File) {
	const { records, lineCount } = await readJsonlFile(source, undefined, undefined, projectDetailRecord)
	return parseCodexSession({ name: source.name, size: source.size, lastModified: 0, lineCount }, records)
}

async function audit(records: unknown[]) {
	const source = file(records)
	const scan = await scanSessionCompression(source)
	const { rows } = scan
	const plan = presetPlan(rows, 'audit')
	const { blob } = await prepare(source, scan, { plan, options: defaults, keep: new Map() })
	const output = new File([blob], source.name)
	const before = await parse(source)
	const after = await parse(output)
	const checks = await compareAudit(before, source, after, output)
	expect(checks.filter(c => !c.equal)).toEqual([])
	return { rows, plan, before, after, output }
}

it.each([
	['user', 'user_message'],
	['assistant', 'agent_message']
])('没有回合边界记录时按 %s 消息自己的 turn_id 分隔同文消息', async (role, type) => {
	const { rows, plan, before, output } = await audit([message({ turn_id: 'a' }, role), mirror({ turn_id: 'b' }, type)])
	expect(rows.map(r => r.turn)).toEqual([1, 2])
	expect(before.trajectory.map(e => e.turnId)).toEqual(['a', 'b'])
	expect(plan.size).toBe(0)
	expect(await output.text()).toContain('"message":"继续"')
})

it('先出现的镜像没有 ID 时，沿用主消息的回合并正常去重', async () => {
	const { plan, before } = await audit([mirror(), message({ turn_id: 'a' })])
	expect(before.trajectory.map(e => e.turnId)).toEqual(['a'])
	expect([...plan]).toEqual([[1, ['event-messages']]])
})

it.each(['local_images', 'images'])('保留含 %s 引用的事件正文，后续同文副本仍一对一匹配', async key => {
	const { rows, plan, after } = await audit([mirror({ [key]: ['/example.png'] }), message(), message(), mirror()])
	expect(rows.map(r => r.mirrorOf)).toEqual([2, undefined, undefined, 3])
	expect([...plan]).toEqual([[4, ['event-messages']]])
	expect(after.trajectory).toHaveLength(2)
})

it('归档头改变序号时，无 ID 的直接调用和内嵌调用仍可校验', async () => {
	const nested = call({ type: 'custom_tool_call', name: 'exec', arguments: undefined, input: "await tools.read_file({path:'demo'})" })
	const { before, after } = await audit([message(), mirror(), call(), nested])
	expect(before.activity.tools).toHaveLength(3)
	expect(after.activity.tools[0].callId).not.toBe(before.activity.tools[0].callId)
})

it('透传元数据只从普通消息清理，工具调用原文不变', async () => {
	const tool = call({ call_id: 'c', ...metadata })
	const { output, plan } = await audit([message(metadata), tool])
	expect([...plan]).toEqual([[1, ['internal-metadata']]])
	expect(await output.text()).toContain(JSON.stringify(tool))
})

it('仍然检出工具调用原文和续接目标的变化', async () => {
	const source = file([call({ call_id: 'a' }), call({ call_id: 'b' }), call({ name: 'write_stdin', call_id: 'c' })])
	const output = file([call({ call_id: 'a', arguments: '{"path":"other"}' }), call({ call_id: 'b' }), call({ name: 'write_stdin', call_id: 'c' })])
	const before = await parse(source)
	const after = await parse(output)
	before.activity.tools[2].continuationTargetId = before.activity.tools[0].id
	after.activity.tools[2].continuationTargetId = after.activity.tools[1].id
	const checks = await compareAudit(before, source, after, output)
	expect(checks.filter(c => !c.equal).map(c => c.label)).toEqual(['工具调用原文', '工具与关联'])
})
