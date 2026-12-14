import type { SessionCompressionRecord as Entry, TraceEvent, TraceKind } from '@/lib/codex-session/types'

const kinds: Record<Entry['kind'], TraceKind> = {
	metadata: 'meta',
	developer: 'developer',
	system: 'system',
	context: 'context',
	user: 'user',
	assistant: 'assistant',
	reasoning: 'reasoning',
	'tool-call': 'tool',
	'tool-result': 'result',
	compaction: 'compact',
	token: 'token',
	event: 'event',
	invalid: 'error',
	unknown: 'event'
}

// A source line owns its bytes exactly once, even when several decoded subcalls reference the same result.
export function archiveEvents(rows: Entry[], trace: TraceEvent[], raw: boolean) {
	const owners = new Map<number, TraceEvent>()
	const linked = new Map<number, number>()
	const lineIds = new Map(rows.map(row => [row.line, row.id]))
	const calls = new Map<string, number>()
	for (const event of trace) {
		const first = event.refs[0].line
		if (!owners.has(first)) owners.set(first, event)
		if (event.tool) calls.set(event.tool.id, first)
		if (event.tool?.continuationTargetId) {
			const parent = calls.get(event.tool.continuationTargetId)
			if (parent) linked.set(first, parent)
		}
		if (event.tool) for (const ref of event.refs.slice(1)) linked.set(ref.line, first)
	}
	return rows.map((row): TraceEvent => {
		const owner = owners.get(row.line)
		const parent = row.mirrorOf ? rows[row.mirrorOf - 1]?.line : linked.get(row.line)
		const parentId = !raw && parent && parent < row.line ? lineIds.get(parent) : undefined
		const tool = raw ? undefined : owner?.tool
		const kind = raw ? kinds[row.kind] : parentId && row.kind === 'tool-call' ? 'subtool' : (owner?.kind ?? kinds[row.kind])
		const label = raw ? [row.recordType, row.payloadType].filter(Boolean).join(' / ') : tool ? '' : row.label
		const text = row.media.length && row.payloadType === 'image_generation_end' ? '生成图片' : row.detail
		const description = !raw && owner ? owner.preview.replace(/ · \d+ 个附件$/, '') : text
		return {
			id: row.id,
			turn: row.turn,
			turnId: owner?.turnId,
			kind,
			refs: [row.ref],
			timestamp: row.timestamp,
			parentId,
			tool,
			preview: [label, description, row.media.length ? row.media.length + ' 个媒体' : ''].filter(Boolean).join(' · ')
		}
	})
}

export const categories = [
	{ key: 'image', label: '图片', color: '#5689ed' },
	{ key: 'media', label: '音视频', color: '#22ac9b' },
	{ key: 'tools', label: '工具结果', color: '#d68c3e' },
	{ key: 'context', label: '上下文', color: '#53a97c' },
	{ key: 'reasoning', label: '推理', color: '#a37ad9' },
	{ key: 'chat', label: '对话', color: '#4ba6c6' },
	{ key: 'other', label: '其他', color: '#909ba9' }
] as const
export function category(row: Entry) {
	if (row.kind === 'tool-result') return 'tools'
	if (['context', 'compaction', 'system', 'developer'].includes(row.kind)) return 'context'
	if (row.kind === 'reasoning') return 'reasoning'
	if (row.kind === 'user' || row.kind === 'assistant') return 'chat'
	return 'other'
}
export function breakdown(rows: Entry[], size: number) {
	const bytes: Record<string, number> = { other: size }

	let count = 0
	for (const row of rows) {
		bytes.other -= row.byteSize
		const key = category(row)
		bytes[key] = (bytes[key] ?? 0) + row.byteSize - row.mediaBytes
		for (const item of row.media) {
			const group = item.type.startsWith('image/') ? 'image' : 'media'
			bytes[group] = (bytes[group] ?? 0) + item.bytes
			if (group === 'image') count++
		}
	}
	return { bytes, count, largest: [...rows].sort((a, b) => b.byteSize - a.byteSize).slice(0, 8) }
}
