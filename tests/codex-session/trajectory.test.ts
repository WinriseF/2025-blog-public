import { commandInput, commandSources } from '../../src/lib/codex-session/trajectory-reader'
import { call, analyze } from './fixtures'
import { analyzeDetail, inspectTrace, searchTrace } from '@winrisef/codex-session/audit'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { indexTrace, matchEvents, visibleRows } from '../../src/app/toolbox/codex-session/trajectory/trace-rows'
import { layoutBars, project, projectSize, viewport, zoomTo } from '../../src/app/toolbox/codex-session/trajectory/timeline-layout'

async function parse(lines: unknown[]) {
	const file = new File(['\ufeff', lines.map(line => JSON.stringify(line)).join('\r\n')], 'test.jsonl')
	const { result } = await analyzeDetail(file, { shell: false })
	return { file, ...result }
}
const turn = (turn_id: string) => ({ type: 'turn_context', payload: { turn_id } })
const user = (text: string) => ({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } })
const mirror = (message: string) => ({ type: 'event_msg', payload: { type: 'user_message', message } })

it('pairs mirrored messages in either order within each turn, retaining repeated user prompts and source bytes', async () => {
	const prompt = '蓝色'.repeat(200) + 'last-segment'
	const { trajectory, file } = await parse([turn('a'), mirror(prompt), user(prompt), user(prompt), mirror(prompt), turn('b'), user(prompt)])
	const prompts = trajectory.filter(e => e.kind === 'user')
	expect(prompts.map(e => [e.turn, e.refs.map(r => r.line)])).toEqual([
		[1, [3, 2]],
		[1, [4, 5]],
		[2, [7]]
	])
	expect(JSON.stringify(trajectory)).not.toContain('last-segment')
	expect((await inspectTrace(file, prompts[0])).message).toBe(prompt)
	expect(await searchTrace(file, 'last-segment')).toEqual([2, 3, 4, 5, 7])
	expect(JSON.stringify(await analyze(file))).not.toContain('蓝色')
})

it('keeps attachment counts while excluding inline images and reasoning from search and previews', async () => {
	const marker = 'hidden-payload'
	const { trajectory, file } = await parse([
		turn('a'),
		{ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_image', image_url: marker.repeat(10000) }] } },
		{ type: 'response_item', payload: { type: 'reasoning', content: marker } },
		{ type: 'compacted', payload: { replacement_history: [marker] } },
		{ type: 'event_msg', payload: { type: 'turn_aborted' } }
	])
	expect(trajectory.map(e => e.kind)).toEqual(['context', 'user', 'compact', 'error'])
	expect(trajectory[1].preview).toContain('1 个附件')
	expect(JSON.stringify(trajectory)).not.toContain(marker)
	expect(await searchTrace(file, marker)).toEqual([])
	expect(project(trajectory, true).timed).toBe(false)
})

it('relates nested arguments to their parent batch and shows one step per reconciled sample', async () => {
	const fixture = readFileSync(new URL('./fixtures/basic-rollout.jsonl', import.meta.url), 'utf8')
	const { file, trajectory, activity } = await parse(
		fixture
			.trim()
			.split('\n')
			.map(line => JSON.parse(line))
	)
	const child = trajectory.find(e => e.kind === 'subtool')!
	const batch = trajectory.find(e => e.tool?.name === 'exec')!
	expect(child.parentId).toBe(batch.id)
	expect(indexTrace(trajectory, []).children.get(batch.id)).toBe(1)
	expect(child.preview).toBe('echo hello')
	const detail = await inspectTrace(file, child)
	expect(JSON.parse(detail.input).cmd).toBe('echo hello')
	expect(detail.output).toContain('Final output')
	expect(trajectory.filter(e => e.step)).toHaveLength(activity.metrics.requestCount)
	expect(trajectory.find(e => e.tool?.name === 'apply_patch')?.preview).toBe('C:\\demo\\hello.txt')
})

it('links polling to its original execution without inflating logical counts', async () => {
	const call = (name: string, call_id: string, args: unknown) => ({ type: 'response_item', payload: { type: 'function_call', name, call_id, arguments: args } })
	const output = (call_id: string, output: unknown) => ({ type: 'response_item', payload: { type: 'function_call_output', call_id, output } })
	const { trajectory, activity } = await parse([
		turn('a'),
		call('exec_command', 'a', { cmd: 'build' }),
		output('a', { session_id: 22 }),
		call('write_stdin', 'b', { session_id: 22 }),
		output('b', { exit_code: 0 })
	])
	expect(trajectory[2].parentId).toBe(trajectory[1].id)
	expect(trajectory[1].tool?.status).toBe('completed')
	expect(activity.metrics.logicalToolCallCount).toBe(1)
})

it('compresses idle intervals without adding overlapping tool durations or inventing times', async () => {
	const call = (call_id: string, seconds: number, wall: number) => ({
		type: 'event_msg',
		timestamp: new Date(seconds * 1000).toISOString(),
		payload: { type: 'exec_command_end', call_id, duration: { secs: wall, nanos: 0 } }
	})
	const { trajectory } = await parse([turn('a'), call('a', 10, 7), call('b', 12, 6), call('c', 50, 1)])
	const timed = project(trajectory, true)
	expect(timed.spans.map(s => [s.start, s.end])).toEqual([
		[0, 7000],
		[3000, 9000],
		[9000, 10000]
	])
	expect(project(trajectory, false).size).toBe(4)
	expect(viewport(-10, 3, 4)).toEqual([0, 3])
	expect(viewport(2, 3, 4)).toEqual([1, 4])
})

it('reveals matching nested calls during search and restores the previous folds when cleared', async () => {
	const { trajectory } = await parse([
		turn('a'),
		user('检查'),
		{
			type: 'response_item',
			payload: {
				type: 'custom_tool_call',
				name: 'exec',
				call_id: 'batch',
				input: "await Promise.all([tools.exec_command({cmd:'ls'}),tools.read_file({path:'nested.md'})])"
			}
		}
	])
	const index = indexTrace(trajectory, [])
	const parent = trajectory.find(event => event.kind === 'tool')!
	const child = trajectory.find(event => event.preview === 'nested.md')!
	const folded = new Set([1])
	const hidden = new Set([parent.id])
	const matches = matchEvents(trajectory, 'nested.md', new Set([parent.refs[0].line]))
	expect(matches).toEqual(new Set([parent.id, child.id]))
	expect(visibleRows(index, matches, folded, hidden, true).map(row => row.key)).toEqual(['turn-1', parent.id, child.id])
	expect(visibleRows(index, null, folded, hidden, false).map(row => row.key)).toEqual(['turn-1'])
	expect(visibleRows(index, null, new Set(), hidden, false).map(row => row.key)).not.toContain(child.id)
})

it('keeps the largest archive record clickable when multiple records share a pixel', async () => {
	const { trajectory } = await parse([user('short'), user('long'), user('last')])
	const metrics = new Map(trajectory.map((e, i) => [e.id, { bytes: i === 1 ? 2000 : 1 }]))
	const { spans, size } = projectSize(trajectory, metrics)
	const { targets } = layoutBars(spans, [0, size], 100, undefined, null, true)
	expect(targets).toHaveLength(2)
	expect(targets[0].count).toBe(2)
	expect(targets[0].span.event).toBe(trajectory[1])
})

it('keeps the pointer anchor and clamps zoom to four events or twenty milliseconds', async () => {
	const { trajectory } = await parse([turn('a'), ...Array.from({ length: 19 }, (_, i) => user('prompt ' + i))])
	const sequence = project(trajectory, false)
	expect(zoomTo(sequence, 5, 8, 0.25)).toEqual([3, 11])
	expect(zoomTo(sequence, 19, 1)).toEqual([16, 20])
	expect(zoomTo(sequence, 10, 20)).toBeUndefined()
	expect(zoomTo({ ...sequence, timed: true, size: 100 }, 0, 1)).toEqual([0, 20])
})

it('attaches one usage sample to an assistant even if its mirrored message arrived first', async () => {
	const { trajectory } = await parse([
		turn('a'),
		{ type: 'event_msg', payload: { type: 'agent_message', message: 'done' } },
		{ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'done' }] } },
		{ type: 'token_usage_record', payload: { response_id: 'r', turn_id: 'a', usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 } } }
	])
	expect(trajectory.map(e => e.kind)).toEqual(['context', 'assistant'])
	expect(trajectory[1].refs.map(ref => ref.line)).toEqual([3, 2, 4])
	expect(trajectory[1].step?.outputTokens).toBe(1)
})

it('命令导出只读取调用记录，保留顺序、重复命令及直接参数，不重复解包同一行', async () => {
	const { file, activity } = await parse([
		user('前置中文🌊'),
		{ type: 'response_item', payload: { type: 'function_call_output', call_id: 'a', output: 'not a command' } },
		call('a', 'exec_command', { cmd: 'cat a.ts' }),
		{
			type: 'response_item',
			payload: {
				type: 'custom_tool_call',
				call_id: 'b',
				name: 'exec',
				input: "await tools.exec_command({cmd:'rg 中文'}); await tools.exec_command({cmd:'git diff'})"
			}
		},
		call('c', 'shell_command', { command: 'cat a.ts' }),
		call('d', 'write_stdin', { session_id: 42, chars: 'do not export' }),
		{ type: 'response_item', payload: { type: 'local_shell_call', call_id: 'e', action: { type: 'exec', command: ['cat', 'file name.txt'] } } }
	])
	const refs = commandSources(activity.tools.toReversed())
	expect(refs.map(r => r.line)).toEqual([3, 4, 5, 7])
	const input = commandInput(file, refs)
	const { result } = await analyzeDetail(input, { shell: false })
	expect(result.processes.map(p => p.command)).toEqual(['cat a.ts', 'rg 中文', 'git diff', 'cat a.ts', 'cat "file name.txt"'])
})

it('命令导出保留跨记录辅助函数定义与覆盖，忽略普通消息和命令返回', async () => {
	const exec = (call_id: string, input: string) => ({ type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id, input } })
	const { file, activity } = await parse([
		exec('define', "store('run','v=>tools.exec_command({cmd:v})')"),
		user('不导出'),
		exec('first', "eval(load('run'))('git status')"),
		exec('update', "store('run',`v=>tools.exec_command({cmd:'cat '+v})`)"),
		exec('second', "eval(load('run'))('a.ts')"),
		exec('end', "text('done')")
	])
	const refs = commandSources(activity.tools)
	expect(refs.map(r => r.line)).toEqual([1, 3, 4, 5])
	const { result } = await analyzeDetail(commandInput(file, refs), { shell: false })
	expect(result.processes.map(p => p.command)).toEqual(['git status', 'cat a.ts'])
})
