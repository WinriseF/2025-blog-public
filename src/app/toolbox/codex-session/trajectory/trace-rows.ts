import type { TraceEvent, TurnPerformance } from '@/lib/codex-session/types'

type Row = { key: string; event: TraceEvent } | { key: string; turn: number; count: number; label: string; time?: number }

export function indexTrace(events: TraceEvent[], performance: TurnPerformance[]) {
	const groups = new Map<number, TraceEvent[]>()
	const children = new Map<string, number>()
	const parents = new Map<string, string>()
	const times = new Map(performance.map(turn => [turn.id, turn.durationMs]))
	for (const event of events) {
		const group = groups.get(event.turn)
		if (group) group.push(event)
		else groups.set(event.turn, [event])
		if (event.parentId) {
			parents.set(event.id, event.parentId)
			children.set(event.parentId, (children.get(event.parentId) ?? 0) + 1)
		}
	}
	return { groups, children, parents, times, turns: Array.from(groups.keys()).filter(Boolean) }
}

export function matchEvents(events: TraceEvent[], query: string, lines?: Set<number>) {
	if (!query) return null
	const matches = new Set<string>()
	for (const e of events) {
		const fields = [e.kind, 'l' + e.refs[0]?.line, e.tool?.name, e.tool?.callId, e.preview, 'turn ' + e.turn, e.step?.model]
		// Siblings share their batch's raw source line. Only their own preview identifies an individual call.
		const sourceMatch = lines && !e.tool?.parentCallId && e.refs.some(ref => lines.has(ref.line))
		if (sourceMatch || fields.some(field => field?.toLowerCase().includes(query))) matches.add(e.id)
	}
	return matches
}

export function visibleRows(index: ReturnType<typeof indexTrace>, matches: Set<string> | null, folded: Set<number>, hidden: Set<string>, hideTools: boolean) {
	const items: Row[] = []
	const excluded = new Set(hidden)
	for (const [turn, list] of index.groups) {
		const filtered = matches ? list.filter(event => matches.has(event.id)) : list
		if (!filtered.length) continue
		if (turn)
			items.push({
				turn,
				key: 'turn-' + turn,
				count: filtered.length,
				label: list.find(event => event.kind === 'user')?.preview ?? '',
				time: index.times.get(list.find(event => event.turnId)?.turnId ?? '')
			})
		// Search temporarily bypasses all folds without mutating the user's selection.
		if (!matches && folded.has(turn)) continue
		for (const event of filtered) {
			if (!matches && hideTools && (event.tool || event.kind === 'result' || event.kind === 'tool')) continue
			if (!matches && event.parentId && excluded.has(event.parentId)) {
				excluded.add(event.id)
				continue
			}
			items.push({ key: event.id, event })
		}
	}
	return items
}
