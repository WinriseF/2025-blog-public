import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { analyzeDetail } from '@winrisef/codex-session/audit'
import { createTimeline } from '@winrisef/codex-session'
import { analyze } from './fixtures'
import { importSessions } from '../../src/lib/codex-session/import-sessions'
import { restoreCard } from '../../src/lib/codex-session/collection'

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
	const analysis = await analyze(file)
	const db = await createTimeline()
	const {
		changed: [{ card, entry }]
	} = await importSessions(db, [{ key: 's', file }], new Map(), () => {})
	db.dispose()
	const detail = (await analyzeDetail(file, { shell: false })).result
	expect(card.source).toEqual(detail.source)
	expect(analysis.summary.invalidRecords).toBe(1)
	expect(analysis.summary.tokenUsage.steps.map(step => step.sourceRef.line)).toEqual(detail.tokenUsage.samples.map(sample => sample.sourceRef.line))
	expect(JSON.stringify({ card, entry }).length).toBeLessThan(16 * 1024)
	expect(card.tokens).toBe(detail.tokenUsage.total?.total)
})

it('日志详情和目录汇总对同一批工具、乱序返回及文本耗时使用相同证据', async () => {
	const lines = [
		{ type: 'turn_context', payload: { turn_id: 't', model: 'gpt-test', cwd: '/demo' } },
		{
			type: 'response_item',
			payload: { type: 'custom_tool_call', name: 'exec', call_id: 'outer', input: "await Promise.all([tools.exec_command({cmd:'ls'}),tools.web__run({})])" }
		},
		{ type: 'response_item', payload: { type: 'function_call_output', call_id: 'late', output: { wall_time_seconds: 0.5, output: 'Wall time: 6 seconds' } } },
		{ type: 'response_item', payload: { type: 'function_call', call_id: 'late', name: 'read_file' } },
		{ type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'outer', output: 'Script completed\nWall time: 0.2 seconds' } },
		{ type: 'token_usage_record', payload: { response_id: 'r', turn_id: 't', usage: { total_tokens: 10 } } }
	]
	const file = new File(
		lines.map((line, i) => JSON.stringify({ ...line, timestamp: new Date(1700000000000 + i * 2500).toISOString() }) + '\n'),
		'parity.jsonl'
	)
	const { result: detail } = await analyzeDetail(file, { shell: false })
	const summary = await analyze(file)
	expect(summary.activity).toMatchObject(Object.fromEntries(Object.entries(detail.activity.metrics).map(([key, value]) => [key, value ?? null])))
	expect(summary.activity).toMatchObject({ logicalToolCallCount: 3, toolExecutionCount: 2, toolDurationMs: 700 })
	expect(summary.requests[0]).toMatchObject({ toolCallCount: 3, toolExecutionCount: 2, toolDurationMs: detail.activity.requests[0].toolDurationMs })
})

it('only restores complete cached cards and never inserts a rejected entry into the timeline', async () => {
	const db = await createTimeline()
	try {
		const file = new File([readFileSync(new URL('./fixtures/basic-rollout.jsonl', import.meta.url))], 'a.jsonl')
		const source = { file, key: 'a' }
		const {
			changed: [{ card, entry }]
		} = await importSessions(db, [source], new Map(), () => {})
		db.clear()
		const legacy = structuredClone(card)
		Reflect.deleteProperty(legacy.coverage, 'partialExecs')
		expect(restoreCard(db, source, { card: legacy, entry })).toBeUndefined()
		for (const path of ['source', 'meta', 'activity', 'coverage', 'projectKeys', 'decodedBytes', 'complete']) {
			const damaged = structuredClone(card)
			Reflect.deleteProperty(damaged, path)
			expect(restoreCard(db, source, { card: damaged, entry })).toBeUndefined()
		}
		expect(restoreCard(db, source, { card, entry: { ...entry, samples: [] } })).toBeUndefined()
		expect(restoreCard(db, source, { card, entry: { ...entry, size: 0 } })).toBeUndefined()
		expect(db.query({}).sourceIds).toEqual([])
		expect(restoreCard(db, source, { card, entry })).toEqual(card)
		expect(db.query({}).sourceIds).toEqual(['a'])
	} finally {
		db.dispose()
	}
})

it('并行导入复用未变文件，单独重试写入中的文件，失败文件不影响其他摘要', async () => {
	const db = await createTimeline()
	try {
		const raw = readFileSync(new URL('./fixtures/basic-rollout.jsonl', import.meta.url))
		const cached = { key: 'cached', file: new File([raw], 'cached.jsonl') }
		const first = await importSessions(db, [cached], new Map(), () => {})
		db.clear()
		const latest = new File([raw], 'live.jsonl', { lastModified: 2 })
		let retried = 0
		const live = {
			key: 'live',
			file: new File([raw], 'live.jsonl', { lastModified: 1 }),
			handle: {
				getFile: async () => {
					retried++
					return latest
				}
			} as FileSystemFileHandle
		}
		Object.defineProperty(live.file, 'stream', {
			value: () => {
				throw new Error('unreadable')
			}
		})
		const invalid = { key: 'bad', file: new File(['!'], 'bad.jsonl') }
		const sizes: number[] = []
		const { sessions, failures, changed } = await importSessions(db, [cached, invalid, live], new Map([['cached', first.changed[0]]]), p => {
			expect(p.reusedFiles).toBe(1)
			sizes.push(p.bytesRead)
		})
		expect(retried).toBe(1)
		expect(failures.map(f => f.key)).toEqual(['bad'])
		expect(changed.map(c => c.card.key)).toEqual(['live'])
		expect(changed[0].card.source.lastModified).toBe(2)
		expect(sessions).toHaveLength(2)
		expect(db.query().storage.totalBytes).toBe(raw.length * 2)
		expect(sizes).toEqual([...sizes].sort((a, b) => a - b))
		expect(sizes.at(-1)).toBe(raw.length * 2 + 1)
	} finally {
		db.dispose()
	}
})

it('累计用量低于步骤合计时，缓存保留原始值并复用核对后的总量', async () => {
	const db = await createTimeline()
	try {
		const lines = [150, 180].map(total_tokens => {
			const usage = { input_tokens: total_tokens - 30, output_tokens: 30, total_tokens }
			return JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: usage, last_token_usage: usage } } })
		})
		const source = { key: 'a', file: new File([lines.join('\n')], 'a.jsonl') }
		const {
			changed: [hit]
		} = await importSessions(db, [source], new Map(), () => {})
		expect(hit.card).toMatchObject({ recordedTokens: 180, tokens: 330 })
		db.clear()
		expect(restoreCard(db, source, { ...hit, card: { ...hit.card, tokens: 180 } })).toBeUndefined()
		expect(restoreCard(db, source, hit)).toEqual(hit.card)
		expect(db.query({}).total.total).toBe(330)
	} finally {
		db.dispose()
	}
})

it('reacquires a stale dropped File without handles once and keeps its fresh metadata', async () => {
	const raw = readFileSync(new URL('./fixtures/basic-rollout.jsonl', import.meta.url))
	const db = await createTimeline()
	const stale = new File([raw], 'active.jsonl', { lastModified: 1 })
	Object.defineProperty(stale, 'stream', {
		value: () => {
			throw Error('stale')
		}
	})
	const current = new File([raw, '\n'], 'active.jsonl', { lastModified: 2 })
	const source = { key: 'month/active.jsonl', file: stale }
	const calls: string[] = []
	try {
		const result = await importSessions(db, [source], new Map(), () => {}, {
			reread: async key => {
				calls.push(key)
				return current
			}
		})
		expect(calls).toEqual([source.key])
		expect(source.file).toBe(current)
		expect(result.recovered).toBe(1)
		expect(result.failures).toEqual([])
		expect(result.changed[0].card.source.size).toBe(current.size)
		expect(db.query().storage.totalBytes).toBe(current.size)
		db.clear()
		const failed = await importSessions(db, [{ ...source, file: stale }], new Map(), () => {}, {
			reread: async key => {
				calls.push(key)
				return stale
			}
		})
		expect(failed.recovered).toBe(0)
		expect(failed.failures).toHaveLength(1)
		expect(calls).toHaveLength(2)
	} finally {
		db.dispose()
	}
})
