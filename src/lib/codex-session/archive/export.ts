import type { CodexRecord } from '../record-utils'
import type {
	SessionCompressionScan,
	SessionCompressionRecord as Entry,
	SessionCompressionReport,
	SessionCompressionRuleId as Rule,
	TraceEvent
} from '../types'
import { messageText } from '../trajectory'
import { rewriteRecord, withoutInlineMedia } from './transform'
import { dropRules, type OutputOptions, type Plan } from './rules'

export type Edits = { plan: Plan; options: OutputOptions; keep: Map<number, number[]> }
export type CachedEdit = { key: string; body: Blob | null }
export type Prepared = { blob: Blob; report: SessionCompressionReport; sizes: Map<number, number> }
export async function readRow(file: Blob, row: Entry) {
	return file.slice(row.ref.byteStart, row.ref.byteEnd).text()
}

export async function prepare(
	file: File,
	scan: SessionCompressionScan,
	edits: Edits,
	cache = new Map<number, CachedEdit>(),
	signal?: AbortSignal
): Promise<Prepared> {
	const { plan, options, keep } = edits
	const sizes = new Map<number, number>()
	const parts: BlobPart[] = []
	const counts = new Map<Rule, number>()
	let droppedRecords = 0,
		rewrittenRecords = 0
	const first = scan.rows[0]
	const bom = first && first.ref.byteStart >= 3 && new Uint8Array(await file.slice(0, 3).arrayBuffer()).join(',') === '239,187,191' ? 3 : 0
	let cursor = bom
	for (const row of scan.rows) {
		signal?.throwIfAborted()
		const seq = row.sequence
		const selected = plan.get(seq)
		if (!selected?.length) {
			cache.delete(seq)
			continue
		}
		if (!selected.every(rule => row.actions.includes(rule))) throw new Error('第 ' + row.line + ' 行包含无效操作')
		const drop = selected.some(rule => dropRules.has(rule))
		if (drop && selected.length !== 1) throw new Error('整条删除与字段操作不能同时使用')
		const key = JSON.stringify([selected, selected.includes('tool-outputs') ? options : null, keep.get(seq)])
		let edit = cache.get(seq)
		if (edit?.key !== key) {
			if (drop) edit = { key, body: null }
			else {
				const text = await readRow(file, row)
				signal?.throwIfAborted()
				const record: CodexRecord = JSON.parse(text)
				const after = JSON.stringify(rewriteRecord(record, row, selected, options, keep.get(seq)))
				const body = new Blob([after])
				// A threshold or marker must never make a tool result larger.
				if (after === JSON.stringify(record) || (selected.length === 1 && selected[0] === 'tool-outputs' && body.size >= row.byteSize)) {
					cache.delete(seq)
					continue
				}
				edit = { key, body }
			}
			cache.set(seq, edit)
		}
		if (cursor < row.ref.byteStart) parts.push(file.slice(cursor, row.ref.byteStart))
		if (edit.body) {
			parts.push(edit.body)
			cursor = row.ref.byteEnd
			rewrittenRecords++
		} else {
			cursor = row.end
			droppedRecords++
		}
		sizes.set(seq, edit.body?.size ?? 0)
		for (const id of selected) counts.set(id, (counts.get(id) ?? 0) + 1)
	}
	if (cursor < file.size) parts.push(file.slice(cursor))
	if (sizes.size) {
		const manifest = {
			type: 'audit_compaction_meta',
			payload: { version: 2, source_bytes: file.size, selections: Array.from(counts, ([rule_id, records]) => ({ rule_id, records })) }
		}
		parts.unshift(JSON.stringify(manifest) + '\n')
	}
	if (bom) parts.unshift(file.slice(0, bom))
	const blob = sizes.size ? new Blob(parts, { type: 'application/x-ndjson;charset=utf-8' }) : file
	const report = {
		sourceBytes: file.size,
		outputBytes: blob.size,
		sourceRecords: scan.rows.length,
		outputRecords: scan.rows.length - droppedRecords + Number(sizes.size > 0),
		droppedRecords,
		rewrittenRecords,
		invalidRecords: scan.invalidRecords,
		rules: scan.rules.filter(rule => counts.has(rule.id)).map(rule => ({ ...rule, affectedRecords: counts.get(rule.id)! }))
	}
	return { blob, report, sizes }
}

export async function conversation(file: File, events: TraceEvent[], signal?: AbortSignal) {
	const parts: BlobPart[] = ['# Codex Session\n']
	let turn = -1
	for (const event of events) {
		signal?.throwIfAborted()
		if (event.kind !== 'assistant' && event.kind !== 'user') continue
		const ref = event.refs[0]
		const text = withoutInlineMedia(messageText(JSON.parse(await file.slice(ref.byteStart, ref.byteEnd).text())))
		if (event.turn !== turn) {
			turn = event.turn
			parts.push('\n## Turn ' + turn + '\n')
		}
		parts.push('\n### ' + (event.kind === 'assistant' ? 'Assistant' : 'User') + '\n\n' + (text || '[无文本内容]') + '\n')
	}
	return new Blob(parts, { type: 'text/markdown;charset=utf-8' })
}
