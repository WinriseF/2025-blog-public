import type { SessionSummary } from './types'

export const MiB = 1024 ** 2
export const largeFileBytes = 100 * MiB
const limits = [1, 10, 50, 100, 500, 1024, Infinity].map(n => n * MiB)

export function summarizeStorage(sessions: SessionSummary[]) {
	const ranked = [...sessions].sort((a, b) => b.source.size - a.source.size || a.key.localeCompare(b.key))
	const ranks = new Map<string, number>()
	const buckets = limits.map((upper, i) => ({ lower: limits[i - 1] ?? 0, upper, count: 0, bytes: 0 }))
	const totals = { totalBytes: 0, largeCount: 0, largeBytes: 0, top5Bytes: 0, top10Bytes: 0 }
	for (const [index, session] of ranked.entries()) {
		const bytes = session.source.size
		ranks.set(session.key, index + 1)
		totals.totalBytes += bytes
		if (index < 5) totals.top5Bytes += bytes
		if (index < 10) totals.top10Bytes += bytes
		if (bytes >= largeFileBytes) {
			totals.largeCount++
			totals.largeBytes += bytes
		}
		const bucket = buckets.find(item => bytes < item.upper)!
		bucket.count++
		bucket.bytes += bytes
	}
	const n = ranked.length
	const medianBytes = n ? (ranked[Math.floor((n - 1) / 2)].source.size + ranked[Math.floor(n / 2)].source.size) / 2 : undefined
	return {
		...totals,
		averageBytes: n ? totals.totalBytes / n : undefined,
		medianBytes,
		p95Bytes: ranked[n - Math.ceil(n * 0.95)]?.source.size,
		ranked,
		ranks,
		buckets
	}
}

export type StorageMetrics = ReturnType<typeof summarizeStorage>

export function sessionToken(session: SessionSummary) {
	return session.tokenUsage.total?.total ?? (session.tokenUsage.samples.reduce((sum, sample) => sum + sample.total, 0) || undefined)
}

const sortScores = {
	newest: (s: SessionSummary) => Date.parse(s.meta.startedAt ?? ''),
	oldest: (s: SessionSummary) => -Date.parse(s.meta.startedAt ?? ''),
	duration: (s: SessionSummary) => Date.parse(s.meta.endedAt ?? '') - Date.parse(s.meta.startedAt ?? ''),
	tokens: (s: SessionSummary) => sessionToken(s) ?? -1,
	steps: (s: SessionSummary) => s.requestCount,
	smallest: (s: SessionSummary) => -s.source.size
}

export type SessionOrder = 'largest' | keyof typeof sortScores

export function orderSessions({ ranked }: StorageMetrics, order: SessionOrder) {
	if (order === 'largest') return ranked
	const score = sortScores[order]
	// Compute each sort key once, keeping undated sessions last.
	return ranked
		.map(session => {
			const value = score(session)
			return { session, value: Number.isFinite(value) ? value : -Infinity }
		})
		.sort((a, b) => b.value - a.value)
		.map(item => item.session)
}
