import type { TraceEvent } from '@/lib/codex-session/types'
import type { indexTrace } from '@winrisef/codex-session/analytics'
export { indexTrace, matchEvents } from '@winrisef/codex-session/analytics'

type Row = { key: string; event: TraceEvent } | { key: string; turn: number; count: number; label: string; time?: number }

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
