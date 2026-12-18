import { createTimeline } from '@winrisef/codex-session'
import { analyzeDetail, estimateApiCost as price, type SessionTokenUsage, type SourceRef } from '@winrisef/codex-session/audit'
import catalog from '../../src/config/codex-api-pricing.json'

export type RecordEnvelope = {
	sequence: number
	sourceRef: SourceRef
	record: { type: string; timestamp?: string; payload: Record<string, unknown> }
}
export const recordPayload = (record: RecordEnvelope['record']) => record.payload
export const estimateApiCost = (usage: SessionTokenUsage, fallback?: string) => price(usage, catalog, fallback)
export async function detail(rows: unknown[], shell = false) {
	const input = new File(
		rows.map(row => JSON.stringify(row) + '\n'),
		'test.jsonl'
	)
	return (await analyzeDetail(input, { shell })).result
}
export const parse = (records: RecordEnvelope[]) => detail(records.map(r => r.record))

export async function analyze(file: File) {
	const db = await createTimeline()
	try {
		return await db.analyze(file)
	} finally {
		db.dispose()
	}
}

export const call = (call_id: string, name: string, args: unknown) => ({
	type: 'response_item',
	payload: { type: 'function_call', name, call_id, arguments: JSON.stringify(args) }
})
export const patch = (changes: object, success = true) => ({ type: 'event_msg', payload: { type: 'patch_apply_end', success, changes } })
