import type { SessionSummary } from './types'
import type { CollectionView } from '@winrisef/codex-session/analytics'
export type { SessionOrder } from '@winrisef/codex-session'

export const MiB = 1024 ** 2
export const largeFileBytes = 100 * MiB
const limits = [1, 10, 50, 100, 500, 1024, Infinity].map(n => n * MiB)

// Compressed logs may only cross the preview threshold after decoding.
export function isLargeSession(size: number, decodedBytes = 0) {
	return Math.max(size, decodedBytes) >= largeFileBytes
}

export function storageView(sessions: Map<string, SessionSummary>, { metrics, largest, ordered }: CollectionView) {
	const { storage } = metrics
	const card = (key: string) => sessions.get(key)!
	return {
		...storage,
		ranked: largest.map(card),
		ordered: ordered.map(card),
		ranks: new Map(largest.map((key, i) => [key, i + 1])),
		buckets: storage.buckets.map((bucket, i) => ({ ...bucket, lower: limits[i - 1] ?? 0, upper: limits[i] }))
	}
}

export type StorageMetrics = ReturnType<typeof storageView>
