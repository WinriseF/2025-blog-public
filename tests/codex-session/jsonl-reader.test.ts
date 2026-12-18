import { describe, expect, it, vi } from 'vitest'
import { indexedRecords } from '@winrisef/codex-session'
import { parseDetail } from '@winrisef/codex-session/audit'

describe('readJsonlFile', () => {
	it('only snapshots detail imports and preserves byte ranges, malformed lines and file metadata', async () => {
		for (const prefix of ['', '\ufeff']) {
			const line = JSON.stringify({ type: 'event_msg', payload: { message: '中文🌊'.repeat(25000) } })
			const file = new File([prefix, 'invalid\r\n\r\n', line, '\n'], 'rollout.jsonl', { type: 'application/x-ndjson', lastModified: 1234 })
			const { snapshot: source } = await parseDetail(file)
			const records = await Array.fromAsync(indexedRecords(source))
			expect(source).not.toBe(file)
			expect(source).toMatchObject({ name: file.name, type: file.type, lastModified: file.lastModified, size: file.size })
			expect(Buffer.from(await source.arrayBuffer()).equals(Buffer.from(await file.arrayBuffer()))).toBe(true)
			const { byteStart, byteEnd } = records[1]
			expect(await source.slice(byteStart, byteEnd).text()).toBe(line)
		}
	})

	it('保留物理行号并在 BOM、空行和损坏行后继续', async () => {
		const file = new File(
			['\ufeff{"type":"session_meta","payload":{}}\r\n\r\nnot-json\n{"type":"event_msg","payload":{"type":"task_complete"}}'],
			'session.jsonl'
		)
		const records = await Array.fromAsync(indexedRecords(file))

		expect(records).toHaveLength(3)
		expect(records.map(item => item.line)).toEqual([1, 3, 4])
		expect(records[1].diagnostic).toBeTruthy()
		expect(records[2].type).toBe('event_msg')
	})

	it('逐字节读取时保留跨块中文、表情、CRLF 和源字节范围', async () => {
		const stream = vi.spyOn(Blob.prototype, 'stream').mockImplementation(function (this: Blob) {
			const blob = this
			return new ReadableStream<Uint8Array<ArrayBuffer>>({
				async start(controller) {
					const bytes = new Uint8Array(await blob.arrayBuffer())
					for (let offset = 0; offset < bytes.length; offset++) controller.enqueue(bytes.subarray(offset, offset + 1))
					controller.close()
				}
			})
		})
		try {
			const first = '{"type":"session_meta","payload":{"id":"中文🌊"}}'
			const last = '{"type":"event_msg","payload":{"text":"第二行"}}'
			const file = new File(['\ufeff' + first + '\r\n\n' + last], 'utf8.jsonl')
			const records = await Array.fromAsync(indexedRecords(file))
			expect(records.every(row => !row.diagnostic)).toBe(true)
			expect(records.at(-1)?.line).toBe(3)
			expect(records.map(item => item.line)).toEqual([1, 3])
			expect(await records[0].read()).toMatchObject({ payload: { id: '中文🌊' } })
			expect(await records[1].read()).toMatchObject({ payload: { text: '第二行' } })
			for (const [index, expected] of [first, last].entries()) {
				const ref = records[index]
				expect(await file.slice(ref.byteStart, ref.byteEnd).text()).toBe(expected)
			}
		} finally {
			stream.mockRestore()
		}
	})
})
