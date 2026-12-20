import type { TraceEvent } from '@/lib/codex-session/types'

export type Range = [number, number]

export function duration(event: TraceEvent) {
	return event.step?.spanMs ?? event.tool?.durationMs
}

function lane(event: TraceEvent) {
	if (['event', 'token', 'meta'].includes(event.kind)) return 3
	if (event.tool || ['tool', 'subtool', 'result'].includes(event.kind)) return 2
	return ['model', 'assistant', 'compact', 'error', 'reasoning'].includes(event.kind) ? 1 : 0
}

function projectInOrder(events: TraceEvent[]) {
	const spans = events.map((event, index) => ({ event, start: index, end: index + 1, lane: lane(event) }))
	return { spans, size: spans.length, timed: false }
}

function startTime(event: TraceEvent) {
	return Date.parse(event.step?.startedAt ?? event.tool?.startedAt ?? event.timestamp ?? '')
}

export function hasTiming(events: TraceEvent[]) {
	return events.some(event => (duration(event) ?? 0) > 0 && Number.isFinite(startTime(event)))
}

export function project(events: TraceEvent[], timed: boolean) {
	if (!timed) return projectInOrder(events)
	const spans = events.map(event => {
		const width = duration(event) ?? 0
		const start = startTime(event)
		return { event, start, end: start + width, lane: lane(event) }
	})
	if (!spans.some(span => Number.isFinite(span.start) && span.end > span.start)) return projectInOrder(events)
	// Collapse uncovered gaps, preserving concurrent intervals. Untimed events stay in the ledger.
	const sorted = spans.filter(s => Number.isFinite(s.start)).sort((a, b) => a.start - b.start)
	let covered = sorted[0].start
	let offset = covered
	for (const span of sorted) {
		offset += Math.max(0, span.start - covered)
		covered = Math.max(covered, span.end)
		span.start -= offset
		span.end -= offset
	}
	return { spans: sorted, size: covered - offset, timed: true }
}

export type RowMetric = { bytes: number; after?: number }
export function projectSize(events: TraceEvent[], metrics: Map<string, RowMetric>) {
	let size = 0
	const spans = events.map(event => {
		const start = size
		size += Math.max(1, metrics.get(event.id)?.bytes ?? 0)
		return { event, start, end: size, lane: lane(event) }
	})
	return { spans, size, timed: false }
}

export function intersect(start: number, end: number, range: Range) {
	return start <= range[1] && end >= range[0]
}

export function viewport(start: number, size: number, total: number): Range {
	const width = Math.min(total, size)
	const left = Math.max(0, Math.min(total - width, start))
	return [left, left + width]
}

export type TimelineModel = ReturnType<typeof project>
export type TimelineSpan = TimelineModel['spans'][number]

export function zoomTo(model: TimelineModel, anchor: number, size: number, fraction = 0.5): Range | undefined {
	const width = Math.max(model.timed ? 20 : 4, size)
	if (width >= model.size) return undefined
	return viewport(anchor - fraction * width, width, model.size)
}

// Keep one interactive target per lane/pixel. Archive size mode favors the widest record.
export function layoutBars(
	spans: TimelineSpan[],
	windowRange: Range,
	width: number,
	selected: TraceEvent | undefined,
	matches: Set<string> | null,
	preferWider: boolean
) {
	const [left, right] = windowRange
	const size = right - left
	const slots = new Map<number, { span: TimelineSpan; priority: number; count: number }>()
	const boundaries: number[] = []
	let lastTurn = 0
	for (const span of spans) {
		const pixel = ((span.start - left) / size) * width
		if (span.event.turn > lastTurn) {
			lastTurn = span.event.turn
			if (pixel > 0 && pixel < width && pixel - (boundaries.at(-1) ?? -10) > 5) boundaries.push(pixel)
		}
		if (!intersect(span.start, span.end, windowRange)) continue
		const key = Math.floor(Math.max(0, pixel)) * 4 + span.lane
		const old = slots.get(key)
		const priority = span.event === selected ? 4 : matches?.has(span.event.id) ? 3 : span.event.tool?.status === 'failed' ? 2 : span.end > span.start ? 1 : 0
		// A tiny marker must not obscure a much larger record starting in the same pixel.
		const longer = old && preferWider ? span.end - span.start - (old.span.end - old.span.start) : 0
		if (!old || longer > 0 || (longer === 0 && priority > old.priority)) slots.set(key, { span, priority, count: (old?.count ?? 0) + 1 })
		else old.count++
	}
	return { targets: Array.from(slots.values()), boundaries }
}
