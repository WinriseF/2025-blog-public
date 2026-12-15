import { describe, expect, it } from 'vitest'
import { buildCollectionAnalytics, normalizeProjectKey } from '../../src/lib/codex-session/collection'
import { MiB, orderSessions, summarizeStorage } from '../../src/lib/codex-session/storage'
import type { SessionSummary, SessionSummaryTokenSample } from '../../src/lib/codex-session/types'

function sample(total: number, timestamp: string, cwd: string): SessionSummaryTokenSample {
	return {
		input: total - 20,
		freshInput: total - 40,
		cachedInput: 20,
		cacheWriteInput: 0,
		output: 20,
		reasoningOutput: 5,
		total,
		timestamp,
		cwd,
		model: 'gpt-test',
		spanMs: 10_000,
		toolCallCount: 0,
		toolExecutionCount: 0,
		timedToolExecutionCount: 0,
		toolDurationMs: 0
	}
}

function summary(id: string, samples: SessionSummaryTokenSample[], inherited = false, recordedTotal?: number): SessionSummary {
	const cwd = samples.at(-1)?.cwd
	return {
		key: `key-${id}`,
		source: { name: `${id}.jsonl`, size: 100, lastModified: 1, recordCount: 5, lineCount: 5 },
		meta: {
			id,
			cwd,
			startedAt: samples[0]?.timestamp,
			endedAt: samples.at(-1)?.timestamp,
			model: 'gpt-test',
			models: ['gpt-test'],
			isSubagent: inherited
		},
		tokenUsage: {
			status: recordedTotal ? 'available' : 'missing',
			scope: inherited ? 'possibly-inherited' : 'session',
			total: recordedTotal ? { input: recordedTotal - 20, freshInput: recordedTotal - 40, cachedInput: 20, cacheWriteInput: 0, output: 20, reasoningOutput: 5, total: recordedTotal } : undefined,
			samples
		},
		performance: { turns: [] },
		activity: {
			requestCount: samples.length,
			reasoningOutputTokens: samples.reduce((total, item) => total + item.reasoningOutput, 0),
			visibleOutputTokens: samples.reduce((total, item) => total + item.output - item.reasoningOutput, 0),
			toolRequestCount: 0,
			logicalToolCallCount: 0,
			toolExecutionCount: 0,
			timedToolExecutionCount: 0,
			toolDurationMs: 0,
			observedDurationMs: 0,
			nonToolDurationMs: 0
		},
		projectKeys: [...new Set(samples.map(item => normalizeProjectKey(item.cwd)))],
		requestCount: samples.length,
		warningCount: 0
	}
}

describe('session collection analytics', () => {
	it('按本地日期和请求当时的项目汇总 Token', () => {
		const sessions = [
			summary('root', [
				sample(100, '2026-01-01T10:00:00', 'C:\\work\\alpha'),
				sample(200, '2026-01-02T10:00:00', 'C:\\work\\beta')
			], false, 350),
			summary('child', [sample(500, '2026-01-02T11:00:00', 'C:\\work\\alpha')], true, 900)
		]
		const analytics = buildCollectionAnalytics(sessions, {})

		expect(analytics.total.total).toBe(1250)
		expect(analytics.requestCount).toBe(3)
		expect(analytics.daily.map(day => [day.key, day.total])).toEqual([['2026-01-01', 100], ['2026-01-02', 1150]])
		expect(analytics.projects.map(project => [project.label, project.total])).toEqual([['alpha', 1000], ['beta', 250]])
		expect(analytics.unallocatedTokens).toBe(450)
	})

	it('每个选中 rollout 都按自己的累计总量统计', () => {
		const root = summary('root', [sample(100, '2026-01-01T10:00:00', 'C:\\work\\alpha')], false, 100)
		const child = summary('child', [sample(200, '2026-01-01T11:00:00', 'C:\\work\\alpha')], true, 900)
		const analytics = buildCollectionAnalytics([root, child], {})
		expect(analytics.total.total).toBe(1000)
		expect(analytics.sessions).toHaveLength(2)
		expect(analytics.unallocatedTokens).toBe(700)
	})

	it('项目筛选只统计归属于该项目的请求', () => {
		const session = summary('mixed', [
			sample(100, '2026-01-01T10:00:00', 'C:\\work\\alpha'),
			sample(200, '2026-01-02T10:00:00', 'C:\\work\\beta')
		])
		const analytics = buildCollectionAnalytics([session], { projectKey: normalizeProjectKey('C:\\work\\alpha') })
		expect(analytics.total.total).toBe(100)
		expect(analytics.requestCount).toBe(1)
		expect(analytics.projects).toHaveLength(1)
	})

	it('内部 Session ID 相同的不同 rollout 仍分别统计', () => {
		const first = summary('shared', [sample(100, '2026-01-01T10:00:00', 'C:\\work\\alpha')])
		const second = { ...summary('shared', [sample(200, '2026-01-01T11:00:00', 'C:\\work\\alpha')]), key: 'second-rollout' }
		const analytics = buildCollectionAnalytics([first, second], {})
		expect(analytics.sessions).toHaveLength(2)
		expect(analytics.total.total).toBe(300)
	})

	it('按筛选后的回合汇总响应性能', () => {
		const session = summary('timed', [sample(100, '2026-01-01T10:00:05', 'C:\\work\\alpha')])
		session.performance.turns = [{
			id: 'turn-1',
			startedAt: '2026-01-01T10:00:00',
			firstResponseAt: '2026-01-01T10:00:02',
			endedAt: '2026-01-01T10:00:10',
			cwd: 'C:\\work\\alpha',
			model: 'gpt-test',
			requestCount: 1,
			outputTokens: 20
		}]
		const analytics = buildCollectionAnalytics([session], { projectKey: normalizeProjectKey('C:\\work\\alpha') })
		expect(analytics.performance).toMatchObject({ firstResponseP50Ms: 2000, averageTurnDurationMs: 10000, outputTokensPerSecond: 2 })
	})

	it('按请求汇总思考比例和工具活动', () => {
		const timedSample = sample(100, '2026-01-01T10:00:05', 'C:\\work\\alpha')
		timedSample.toolCallCount = 2
		timedSample.toolExecutionCount = 1
		timedSample.timedToolExecutionCount = 1
		timedSample.toolDurationMs = 2000
		const session = summary('activity', [timedSample])
		session.performance.turns = [{ id: 'turn-1', durationMs: 10_000, durationSource: 'recorded', requestCount: 1, outputTokens: 20 }]

		const analytics = buildCollectionAnalytics([session], {})
		expect(analytics.activity).toMatchObject({
			reasoningShareOfOutput: 0.25,
			toolRequestRate: 1,
			logicalToolCallCount: 2,
			toolTimeCoverage: 1,
			toolTimeShare: 0.2
		})
	})

	it('筛选工具占比时使用同一批模型步骤的墙钟分母', () => {
		const previousDay = sample(100, '2026-01-01T23:59:00', 'C:\\work\\alpha')
		previousDay.toolDurationMs = 1000
		const selectedDay = sample(100, '2026-01-02T00:04:00', 'C:\\work\\beta')
		selectedDay.spanMs = 300_000
		selectedDay.toolCallCount = 1
		selectedDay.toolExecutionCount = 1
		selectedDay.timedToolExecutionCount = 1
		selectedDay.toolDurationMs = 60_000
		const session = summary('cross-day', [previousDay, selectedDay])
		session.performance.turns = [{
			id: 'turn-1',
			startedAt: '2026-01-01T23:55:00',
			endedAt: '2026-01-02T00:05:00',
			durationMs: 600_000,
			durationSource: 'recorded',
			cwd: 'C:\\work\\alpha',
			model: 'gpt-test',
			requestCount: 2,
			outputTokens: 40
		}]

		const analytics = buildCollectionAnalytics([session], { dateFrom: '2026-01-02', dateTo: '2026-01-02' })
		expect(analytics.activity).toMatchObject({ observedDurationMs: 300_000, toolDurationMs: 60_000, toolTimeShare: 0.2 })
	})
})

it('筛选模型时仅纳入已归属的步骤，累计差额及未知模型不挂到最后一个模型', () => {
	const known = sample(100, '2026-01-01T10:00:00', '/a')
	const unknown = { ...sample(200, '2026-01-01T10:01:00', '/a'), model: undefined }
	const session = summary('mixed', [known, unknown], false, 350)
	expect(buildCollectionAnalytics([session], {}).total.total).toBe(350)
	expect(buildCollectionAnalytics([session], { model: 'gpt-test' })).toMatchObject({ total: { total: 100 }, requestCount: 1, unallocatedTokens: 0 })
})

describe('多 Session 文件存储', () => {
	function file(id: string, bytes: number, samples: SessionSummaryTokenSample[] = []) {
		const session = summary(id, samples)
		session.source.size = bytes
		return session
	}

	it('空集合不产生虚假的百分位数', () => {
		expect(summarizeStorage([])).toMatchObject({ totalBytes: 0, medianBytes: undefined, p95Bytes: undefined, averageBytes: undefined, largeCount: 0, ranked: [] })
	})

	it('按单个文件统计，区间下限包含边界且总计不重不漏', () => {
		const files = [0, 1, 10, 50, 100, 500, 1024].map(size => file(String(size), size * MiB))
		const storage = summarizeStorage(files)
		expect(storage.buckets.map(item => item.count)).toEqual([1, 1, 1, 1, 1, 1, 1])
		expect(storage.buckets.reduce((sum, b) => sum + b.bytes, 0)).toBe(storage.totalBytes)
		expect(storage).toMatchObject({ totalBytes: 1685 * MiB, medianBytes: 50 * MiB, largeCount: 3, largeBytes: 1624 * MiB })
		expect(storage.ranks.get('key-1024')).toBe(1)
		expect(files[0].source.size).toBe(0)
	})

	it('偶数样本取中间两项均值，P95 取最近秩，统计前五和前十', () => {
		const storage = summarizeStorage(Array.from({ length: 20 }, (_, i) => file(String(i), i + 1)))
		expect(storage).toMatchObject({ averageBytes: 10.5, medianBytes: 10.5, p95Bytes: 19, top5Bytes: 90, top10Bytes: 155 })
	})

	it('与项目、模型、日期筛选联动，Token 按步骤计，文件按整份计', () => {
		const mixed = file('mixed', MiB, [sample(120, '2026-01-01T10:00:00', '/a'), sample(200, '2026-01-02T10:00:00', '/b')])
		const small = file('small', MiB - 1, [sample(500, '2026-01-01T12:00:00', '/a')])
		small.source.name = 'small.jsonl.gz'
		const files = [small, mixed]
		const result = buildCollectionAnalytics(files, { model: 'gpt-test', dateTo: '2026-01-01', projectKey: '/a', fileSize: MiB })
		expect(result.total.total).toBe(120)
		expect(result.storage.totalBytes).toBe(MiB)
		expect(result.fileProjects).toEqual([{ key: '/b', bytes: MiB, count: 1 }])
		expect(buildCollectionAnalytics(files, { fileSize: 'underMiB' }).sessions).toEqual([small])
		expect(buildCollectionAnalytics(files, { fileSize: 2 * MiB }).daily).toEqual([])
	})

	it('工作目录缺失时按最常见项目归属，无模型步骤的文件也计入总量', () => {
		const s = sample(100, '2026-01-01T10:00:00', '/a')
		const mixed = file('mixed', 10, [s, s, { ...s, cwd: '/b' }])
		mixed.meta.cwd = undefined
		const { fileProjects, storage } = buildCollectionAnalytics([mixed, file('no-tokens', 50)], {})
		expect(fileProjects).toEqual([{ key: '/a', bytes: 10, count: 1 }, { key: '__unknown_project__', bytes: 50, count: 1 }])
		expect(storage.totalBytes).toBe(60)
	})

	it('排序保持源列表不变，缺失时间排在末尾', () => {
		const a = file('a', 1, [sample(600, '2026-01-01T12:00:00', '/a')])
		const b = file('b', 8, [sample(100, '2026-01-02T12:00:00', '/b'), sample(100, '2026-01-02T13:00:00', '/b')])
		const c = file('c', 3)
		const storage = summarizeStorage([c, b, a])
		expect(orderSessions(storage, 'newest')).toEqual([b, a, c])
		expect(orderSessions(storage, 'oldest')).toEqual([a, b, c])
		expect(orderSessions(storage, 'tokens')).toEqual([a, b, c])
		expect(orderSessions(storage, 'duration')).toEqual([b, a, c])
		expect(orderSessions(storage, 'steps')).toEqual([b, a, c])
		expect(orderSessions(storage, 'smallest')).toEqual([a, c, b])
		expect(orderSessions(storage, 'largest')).toEqual([b, c, a])
	})
})
