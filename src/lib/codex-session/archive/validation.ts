import { processRecord } from './transform'
import { readRow, type CachedEdit, type Edits } from './export'
import { mediaRemoved } from './rules'
import { estimateApiCost } from '../api-cost'
import type { SessionParseResult, SessionCompressionRecord as Entry } from '../types'
import { messageText } from '../trajectory'
export type Check = { label: string; before: string; after: string; equal: boolean; difference?: number }

// Compare content in order, ignoring physical offsets and sequence numbers that change after export.
export async function compareAudit(original: SessionParseResult, source: File, result: SessionParseResult, output: File, signal?: AbortSignal) {
	const checks: Check[] = []
	function compare<T>(label: string, read: (r: SessionParseResult) => T[], display?: (r: SessionParseResult) => string) {
		const a = read(original),
			b = read(result)
		let i = 0
		while (i < Math.min(a.length, b.length) && JSON.stringify(a[i]) === JSON.stringify(b[i])) i++
		const equal = i === a.length && i === b.length
		checks.push({
			label,
			equal,
			before: display?.(original) ?? String(a.length),
			after: display?.(result) ?? String(b.length),
			difference: equal ? undefined : i + 1
		})
	}
	const messages = (r: SessionParseResult) => r.trajectory.filter(e => e.kind === 'user' || e.kind === 'assistant')
	const a = messages(original),
		b = messages(result)
	const text = async (file: File, event: (typeof a)[number]) => {
		const ref = event.refs[0]
		return messageText(JSON.parse(await file.slice(ref.byteStart, ref.byteEnd).text()))
	}
	let i = 0
	for (; i < Math.min(a.length, b.length); i++) {
		signal?.throwIfAborted()
		if (a[i].kind !== b[i].kind || a[i].turn !== b[i].turn || a[i].turnId !== b[i].turnId || (await text(source, a[i])) !== (await text(output, b[i]))) break
	}
	const same = i === a.length && i === b.length
	checks.push({ label: '对话正文与顺序', before: String(a.length), after: String(b.length), equal: same, difference: same ? undefined : i + 1 })
	const calls = (r: SessionParseResult) => r.activity.tools.filter(t => t.origin === 'direct')
	const from = calls(original),
		to = calls(result)
	let c = 0
	for (; c < Math.min(from.length, to.length); c++) {
		signal?.throwIfAborted()
		const src = from[c].sourceRefs[0],
			dest = to[c].sourceRefs[0]
		if ((await source.slice(src.byteStart, src.byteEnd).text()) !== (await output.slice(dest.byteStart, dest.byteEnd).text())) break
	}
	const identical = c === from.length && c === to.length
	checks.push({ label: '工具调用原文', before: String(from.length), after: String(to.length), equal: identical, difference: identical ? undefined : c + 1 })
	compare('工具与关联', r => {
		// Direct IDs and nested code are checked in the original call bytes above.
		// Generated IDs include the source sequence, so compare links by tool order.
		const tools = r.activity.tools
		const positions = new Map(tools.map((tool, index) => [tool.id, index]))
		const link = (id?: string) => (id === undefined ? undefined : (positions.get(id) ?? id))
		return tools.map(t => [
			t.name,
			t.origin,
			t.origin === 'event' ? t.callId : undefined,
			link(t.parentCallId === undefined ? undefined : 'tool-' + t.parentCallId),
			link(t.continuationTargetId),
			t.status,
			t.durationMs,
			t.durationSource,
			t.startedAt,
			t.endedAt
		])
	})
	compare('关键命令', r => r.processes.flatMap(p => p.analysis?.commands.map(c => [p.cwd, c.raw, p.exitCode, p.status]) ?? []))
	compare('文件读取', r => r.fileAudit.reads.map(f => [f.path, f.count]))
	compare('文件补丁', r => r.fileAudit.changes.flatMap(f => f.patches.map(p => [p.path, p.oldPath, p.operation, p.diff, p.additions, p.deletions])))
	compare('模型步骤', r => r.tokenUsage.samples.map(({ id, sequence, sourceRef, ...sample }) => sample))
	compare(
		'Token 与缓存',
		r => [r.tokenUsage.total, r.tokenUsage.contextWindow, r.tokenUsage.complete, r.meta.models],
		r => r.tokenUsage.total?.total.toLocaleString() ?? '—'
	)
	const cost = (r: SessionParseResult) => estimateApiCost(r.tokenUsage, r.meta.models.length === 1 ? r.meta.model : undefined)?.total
	compare(
		'API 等价成本',
		r => [cost(r)],
		r => (cost(r) === undefined ? '—' : '$' + cost(r)!.toFixed(5))
	)
	compare('解析诊断', r => r.diagnostics.map(d => [d.code, d.severity]))
	return checks
}

// Untouched ranges use original Blob slices. Compare each retained payload in edited lines byte-for-byte.
export async function compareMedia(source: File, rows: Entry[], edits: Edits, cache: Map<number, CachedEdit>, signal: AbortSignal) {
	let before = 0,
		after = 0
	const values = (text: string) => {
		const found: string[] = []
		processRecord(JSON.parse(text), { collect: value => found.push(value) })
		return found
	}
	for (const row of rows) {
		if (!row.media.length) continue
		signal.throwIfAborted()
		before += row.media.length
		const edit = cache.get(row.sequence)
		if (!edit) {
			after += row.media.length
			continue
		}
		const removed = mediaRemoved(row, edits.plan.get(row.sequence) ?? [], edits.keep.get(row.sequence))
		const expected = values(await readRow(source, row)).filter((_, i) => !removed[i])
		const actual = edit.body ? values(await edit.body.text()) : []
		if (expected.length !== actual.length || actual.some((value, i) => value !== expected[i]))
			throw new Error('第 ' + row.line + ' 行的附件与保留计划不一致，已停止导出')
		after += actual.length
	}
	return { label: '内嵌媒体 · 按计划', before: String(before), after: String(after), equal: true }
}
