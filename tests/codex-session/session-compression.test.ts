import { presetPlan } from '../../src/lib/codex-session/archive/rules'
import { readJsonlFile } from '../../src/lib/codex-session/jsonl-reader'
import { describe, expect, it } from 'vitest'
import { compressSessionRecords, scanSessionCompression } from '../../src/lib/codex-session/session-compression'
import { recordPayload, type RecordEnvelope } from '../../src/lib/codex-session/record-utils'
import type { SessionCompressionRuleId, SessionCompressionSelection } from '../../src/lib/codex-session/types'

function record(sequence: number, type: string, payload: Record<string, unknown>): RecordEnvelope {
	return {
		sequence,
		sourceRef: { line: sequence, byteStart: sequence * 1000, byteEnd: sequence * 1000 + 900 },
		record: { timestamp: `2026-01-01T00:00:${String(sequence).padStart(2, '0')}.000Z`, type, payload }
	}
}

function records() {
	const usage = { total_token_usage: { total_tokens: 100, output_tokens: 20, reasoning_output_tokens: 10 } }
	return [
		record(1, 'compacted', { message: 'summary', replacement_history: [{ type: 'message', role: 'user', content: 'old context' }] }),
		record(2, 'response_item', { type: 'reasoning', summary: [{ text: 'thinking' }], encrypted_content: 'secret-thinking' }),
		record(3, 'event_msg', { type: 'agent_reasoning', text: 'thinking mirror' }),
		record(4, 'turn_context', {
			turn_id: 'turn-1',
			cwd: 'C:\\work',
			model: 'gpt-test',
			collaboration_mode: 'large instructions',
			permission_profile: { large: true }
		}),
		record(5, 'event_msg', { type: 'token_count', info: usage, rate_limits: { primary: { used_percent: 10 } } }),
		record(6, 'event_msg', { type: 'token_count', info: usage, rate_limits: { primary: { used_percent: 10 } } }),
		record(7, 'response_item', {
			type: 'message',
			role: 'user',
			content: [{ type: 'input_image', image_url: `data:image/png;base64,${'a'.repeat(1000)}` }],
			internal_chat_message_metadata_passthrough: { duplicate: true }
		}),
		record(8, 'response_item', { type: 'custom_tool_call_output', call_id: 'tool-1', output: 'x'.repeat(80_000) }),
		record(9, 'world_state', { cwd: 'C:\\work', state: 'snapshot' }),
		record(10, 'event_msg', { type: 'thread_settings_applied', thread_settings: { instructions: 'runtime settings' } })
	]
}

function file(input: RecordEnvelope[]) {
	return new File(
		input.map(item => JSON.stringify(item.record) + '\n'),
		'test.jsonl'
	)
}

async function compress(input: RecordEnvelope[], selections: SessionCompressionSelection[]) {
	const { blob, report } = await compressSessionRecords(file(input), selections)
	const { records } = await readJsonlFile(new File([blob], 'compressed.jsonl'))
	return { records: records.slice(1), report }
}

async function selections(input: RecordEnvelope[], rules?: SessionCompressionRuleId[]): Promise<SessionCompressionSelection[]> {
	const { rows } = await scanSessionCompression(file(input))
	const plan = presetPlan(rows, 'audit')
	return rows.flatMap(({ actions, sequence }) => {
		const selected = rules ? actions.filter(rule => rules.includes(rule)) : (plan.get(sequence) ?? [])
		return selected.map(ruleId => ({ sequence, ruleId }))
	})
}

describe('Codex Session compression', () => {
	it('扫描当前 Session 中实际存在的可裁剪内容', async () => {
		const scan = await scanSessionCompression(file(records()))
		const stats = new Map(scan.rules.map(rule => [rule.id, rule]))
		const nodes = scan.rows

		expect(stats.get('reasoning')).toMatchObject({ affectedRecords: 2, occurrences: 2 })
		expect(stats.get('runtime-snapshots')).toMatchObject({ affectedRecords: 2, occurrences: 2 })
		expect(stats.get('duplicate-records')).toMatchObject({ affectedRecords: 1, occurrences: 1 })
		expect(stats.get('tool-outputs')?.candidateBytes).toBeGreaterThan(0)
		expect(stats.get('inline-media')).toMatchObject({ affectedRecords: 1, occurrences: 1 })
		expect(nodes).toHaveLength(records().length)
		expect(nodes.map(node => node.line)).toEqual(records().map(item => item.sourceRef.line))
		expect(nodes.map(node => node.kind)).toEqual(expect.arrayContaining(['reasoning', 'user', 'tool-result', 'context', 'token']))
		expect(nodes.find(node => node.line === 7)?.actions).toEqual(expect.arrayContaining(['inline-media', 'internal-metadata', 'conversation-user']))
	})

	it('审计归档保留推理、快照、历史和媒体，仅删除已确认的冗余记录', async () => {
		const input = records()
		const compressed = await compress(input, await selections(input))
		const payloads = compressed.records.flatMap(item => (item.record ? [recordPayload(item.record)] : []))

		expect(payloads.some(payload => payload.type === 'reasoning' || payload.type === 'agent_reasoning')).toBe(true)
		expect(compressed.records.some(item => item.record?.type === 'world_state')).toBe(true)
		expect(payloads.filter(payload => payload.type === 'token_count')).toHaveLength(1)
		expect(payloads.find(payload => payload.type === 'token_count')).toMatchObject({ info: { total_token_usage: { reasoning_output_tokens: 10 } } })
		const message = payloads.find(payload => payload.type === 'message')
		expect(message).toMatchObject({ content: [{ image_url: expect.stringMatching(/^data:image/) }] })
		expect(message).not.toHaveProperty('internal_chat_message_metadata_passthrough')
		expect(payloads.find(payload => payload.type === 'custom_tool_call_output')).toMatchObject({ output: expect.stringMatching(/^x+$/) })
		expect(recordPayload(compressed.records.find(item => item.record?.type === 'compacted')!.record!)).toHaveProperty('replacement_history')
		expect(compressed.report.rewrittenRecords).toBeGreaterThan(0)
	})

	it('深度规则替换媒体并截断超长工具输出', async () => {
		const input = records()
		const compressed = await compress(input, await selections(input, ['inline-media', 'tool-outputs']))
		const payloads = compressed.records.flatMap(item => (item.record ? [recordPayload(item.record)] : []))
		const message = payloads.find(payload => payload.type === 'message')
		const output = payloads.find(payload => payload.type === 'custom_tool_call_output')?.output

		expect(message).toMatchObject({ content: [{ image_url: expect.stringContaining('内嵌媒体已裁剪') }] })
		expect(typeof output).toBe('string')
		expect((output as string).length).toBeLessThan(80_000)
	})

	it('只清理能够和主消息精确匹配的事件正文', async () => {
		const input = [
			record(1, 'response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] }),
			record(2, 'event_msg', { type: 'user_message', message: 'hello' }),
			record(3, 'event_msg', { type: 'user_message', message: 'only-event' })
		]
		const compressed = await compress(input, await selections(input, ['event-messages']))
		const events = compressed.records.flatMap(item => (item.record?.type === 'event_msg' ? [recordPayload(item.record)] : []))

		expect(events[0]).not.toHaveProperty('message')
		expect(events[1]).toMatchObject({ message: 'only-event' })
	})

	it('复用共享调用 ID 规范关联工具名称', async () => {
		const input = [
			record(1, 'response_item', { type: 'function_call', id: 'call-by-id', name: 'read_file', arguments: '{}' }),
			record(2, 'response_item', { type: 'function_call_output', id: 'call-by-id', output: 'done' })
		]
		const { rows: nodes } = await scanSessionCompression(file(input))

		expect(nodes[0].label).toBe('工具调用 · read_file')
		expect(nodes[1].label).toBe('工具结果 · read_file')
	})
})

it('保留无法解析的行和未选内容，支持先出现的镜像、BOM、CRLF 和无末尾换行', async () => {
	const event = JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: '中文' } })
	const message = JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: '中文' } })
	const source = new File(['\ufeff' + event + '\r\n\r\nbroken 😃\r\n' + message], 'test.jsonl')
	const { blob, report } = await compressSessionRecords(source, [{ sequence: 1, ruleId: 'event-messages' }])
	expect((await blob.text()).split('\n').slice(1)).toEqual([
		JSON.stringify({ type: 'event_msg', payload: { type: 'user_message' } }) + '\r',
		'\r',
		'broken 😃\r',
		message
	])
	expect([...new Uint8Array(await blob.slice(0, 3).arrayBuffer())]).toEqual([239, 187, 191])
	expect(report).toMatchObject({ sourceRecords: 3, invalidRecords: 1, rewrittenRecords: 1, outputBytes: blob.size })
})

it('不跨回合去重同文消息，不随正文清除附件', async () => {
	const input = [
		record(1, 'turn_context', { turn_id: 'a' }),
		record(2, 'response_item', { type: 'message', role: 'user', content: '继续' }),
		record(3, 'turn_context', { turn_id: 'b' }),
		record(4, 'event_msg', { type: 'user_message', message: '继续', images: ['data:image/png;base64,AAAA'] }),
		record(5, 'turn_context', { turn_id: 'c' }),
		record(6, 'event_msg', { type: 'user_message', message: '继续' })
	]
	expect(await selections(input)).toEqual([])
})
it('保留首次和变化的环境配置及相同总量但不同的 Token 统计', async () => {
	const count = (cached_input_tokens: number) => ({ type: 'token_count', info: { total_token_usage: { total_tokens: 44, cached_input_tokens } } })
	const input = [
		record(1, 'turn_context', { turn_id: 'a', permission_profile: 'A' }),
		record(2, 'turn_context', { turn_id: 'b', permission_profile: 'B' }),
		record(3, 'turn_context', { turn_id: 'c', permission_profile: 'B' }),
		record(4, 'event_msg', count(4)),
		record(5, 'event_msg', count(5))
	]
	expect(await selections(input)).toEqual([{ sequence: 3, ruleId: 'runtime-context' }])
})

it('按 UTF-8 字节缩短输出，保留首尾、结构化标识和相邻短文本', async () => {
	const id = 'c'.repeat(80000)
	const input = [
		record(1, 'response_item', {
			type: 'function_call_output',
			call_id: 'a',
			output: { session_id: id, output: '前' + '🌊中文'.repeat(8000) + '后', exit_code: 0 }
		})
	]
	const result = await compress(input, await selections(input, ['tool-outputs']))
	const output = recordPayload(result.records[0].record!).output as { output: string }
	expect(output).toMatchObject({ session_id: id, exit_code: 0 })
	expect(output.output).not.toContain('�')
	expect(output.output).toMatch(/^前.*\n…\[已省略 .*\]…\n.*后$/)
	expect(Buffer.byteLength(output.output)).toBeLessThan(66000)
})
