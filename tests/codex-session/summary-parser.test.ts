import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { readJsonlFile } from '../../src/lib/codex-session/jsonl-reader'
import { parseCodexSession } from '../../src/lib/codex-session/parser'
import { parseCodexSessionSummary, projectDetailRecord, projectSummaryRecord } from '../../src/lib/codex-session/summary-parser'

it('keeps summary statistics, late call associations and byte references without retaining log bodies', async () => {
	const fixture = readFileSync(new URL('./fixtures/basic-rollout.jsonl', import.meta.url), 'utf8')
	const large = 'data:image/png;base64,' + 'A'.repeat(512 * 1024)
	const records = [
		{ type: 'compacted', payload: { replacement_history: [{ image_url: large }] } },
		{ type: 'turn_context', payload: { turn_id: 'continued', cwd: '/demo', instructions: large } },
		{ type: 'response_item', payload: { type: 'function_call_output', call_id: 'shell', result: { session_id: 42, output: large, wall_time_seconds: 2 } } },
		{ type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'shell', arguments: large } },
		{ type: 'response_item', payload: { type: 'function_call', name: 'write_stdin', call_id: 'poll', arguments: '{"session_id":42}' } },
		{ type: 'response_item', payload: { type: 'function_call_output', call_id: 'poll', output: { exit_code: 0, output: large } } },
		{ type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { total_tokens: 10 }, total_token_usage: { total_tokens: 999 } } } }
	]
	const body = records.map((record, i) => JSON.stringify({ timestamp: new Date(1700000000000 + i * 1000).toISOString(), ...record })).join('\r\n')
	const file = new File(['\ufeff', fixture.trimEnd(), '\r\n\r\nbroken\n', body], 'summary.jsonl')
	const raw = await readJsonlFile(file)
	const lean = await readJsonlFile(file, undefined, undefined, projectSummaryRecord)
	const source = { name: file.name, size: file.size, lastModified: file.lastModified, lineCount: raw.lineCount }
	expect(lean.lineCount).toBe(raw.lineCount)
	expect(lean.diagnosticCount).toBe(1)
	expect(lean.records.map(({ sourceRef, sequence, parseError }) => [sourceRef, sequence, parseError]))
		.toEqual(raw.records.map(({ sourceRef, sequence, parseError }) => [sourceRef, sequence, parseError]))
	expect(JSON.stringify(lean.records).length).toBeLessThan(16 * 1024)
	expect(parseCodexSessionSummary('s', undefined, source, lean.records)).toStrictEqual(parseCodexSessionSummary('s', undefined, source, raw.records))
})

it('日志详情和目录汇总对同一批工具、乱序返回及文本耗时使用相同证据', async () => {
	const lines = [
		{ type: 'turn_context', payload: { turn_id: 't', model: 'gpt-test', cwd: '/demo' } },
		{ type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'outer', input: "await Promise.all([tools.exec_command({cmd:'ls'}),tools.web__run({})])" } },
		{ type: 'response_item', payload: { type: 'function_call_output', call_id: 'late', output: { wall_time_seconds: 0.5, output: 'Wall time: 6 seconds' } } },
		{ type: 'response_item', payload: { type: 'function_call', call_id: 'late', name: 'read_file' } },
		{ type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'outer', output: 'Script completed\nWall time: 0.2 seconds' } },
		{ type: 'token_usage_record', payload: { response_id: 'r', turn_id: 't', usage: { total_tokens: 10 } } }
	]
	const file = new File(lines.map((line, i) => JSON.stringify({ ...line, timestamp: new Date(1700000000000 + i * 2500).toISOString() }) + '\n'), 'parity.jsonl')
	const source = { name: file.name, size: file.size, lastModified: file.lastModified, lineCount: lines.length }
	const detail = parseCodexSession(source, (await readJsonlFile(file, undefined, undefined, projectDetailRecord)).records)
	const summary = parseCodexSessionSummary('s', undefined, source, (await readJsonlFile(file, undefined, undefined, projectSummaryRecord)).records)
	expect(summary.activity).toEqual(detail.activity.metrics)
	expect(summary.activity).toMatchObject({ logicalToolCallCount: 3, toolExecutionCount: 2, toolDurationMs: 700 })
	expect(summary.tokenUsage.samples[0]).toMatchObject({ toolCallCount: 3, toolExecutionCount: 2, toolDurationMs: detail.activity.requests[0].toolDurationMs })
})
