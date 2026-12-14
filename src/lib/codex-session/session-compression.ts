import { scanSessionCompression, type Progress } from './archive/scan'
import { prepare } from './archive/export'
import { defaults, type Plan } from './archive/rules'
import type { SessionCompressionSelection } from './types'
export { scanSessionCompression }

// For callers without an existing interactive scan.
export async function compressSessionRecords(file: File, selections: SessionCompressionSelection[], progress?: Progress, signal?: AbortSignal) {
	const scan = await scanSessionCompression(file, progress, signal)
	const plan: Plan = new Map()
	for (const { sequence, ruleId } of selections) plan.set(sequence, [...new Set([...(plan.get(sequence) ?? []), ruleId])])
	return prepare(file, scan, { plan, options: defaults, keep: new Map() }, undefined, signal)
}
