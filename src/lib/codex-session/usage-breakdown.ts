import { hashBytes } from './statistics-codec'
import type { CachedSession } from './types'
import catalog from '@/config/codex-api-pricing.json'

// The timeline itself remains independent of model pricing and local days.
// Changes to the price catalog or timezone only invalidate derived buckets.
export async function usageVersion() {
	const config = JSON.stringify([1, Intl.DateTimeFormat().resolvedOptions().timeZone, catalog])
	return hashBytes(new TextEncoder().encode(config).buffer)
}

export function restoreUsage(usage: CachedSession['usage'], version: string | undefined, steps: number) {
	if (!version || usage?.version !== version || !Array.isArray(usage.rows)) return
	let count = 0
	for (const row of usage.rows) {
		if (typeof row?.project !== 'string' || typeof row.model !== 'string' || (row.day !== undefined && typeof row.day !== 'string')) return
		if (!Number.isSafeInteger(row.steps) || row.steps < 1 || row.priced > row.steps) return
		if (![row.input, row.output, row.cached, row.tokens, row.inherited, row.priced, row.cost].every(n => Number.isFinite(n) && n >= 0)) return
		count += row.steps
	}
	return count === steps ? usage.rows : undefined
}
