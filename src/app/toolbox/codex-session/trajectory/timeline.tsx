import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction, type PointerEvent } from 'react'
import type { TraceEvent } from '@/lib/codex-session/types'
import { formatBytes, formatDate, formatDurationMs } from '../format'
import { duration, intersect, layoutBars, viewport, zoomTo, type Range, type TimelineModel, type TimelineSpan, type RowMetric } from './timeline-layout'
import css from './trajectory.module.css'

type Props = {
	metrics?: Map<string, RowMetric>
	model: TimelineModel
	selected?: TraceEvent
	matches: Set<string> | null
	range: Range | null
	onRange: (range: Range | null) => void
	onSelect: (event: TraceEvent) => void
	zoom?: Range
	onZoom: Dispatch<SetStateAction<Range | undefined>>
}

function useTimelineHover(width: number, metrics: Props['metrics']) {
	const cursor = useRef<HTMLDivElement>(null)
	const tooltip = useRef<HTMLDivElement>(null)
	const title = useRef<HTMLElement>(null)
	const details = useRef<HTMLSpanElement>(null)
	const preview = useRef<HTMLDivElement>(null)
	const hovered = useRef<TraceEvent | undefined>(undefined)
	const hideHover = useCallback(() => {
		hovered.current = undefined
		cursor.current!.hidden = true
		tooltip.current!.hidden = true
	}, [])

	// Pointer feedback must reach the current paint without reconciling the bar list.
	function showHover(px: number, event?: TraceEvent) {
		const line = cursor.current!
		const tip = tooltip.current!
		if (!event) {
			if (line.hidden) {
				hovered.current = undefined
				tip.hidden = true
				line.hidden = false
			}
			line.style.transform = `translate3d(${px}px, 0, 0)`
			return
		}
		if (hovered.current !== event) {
			hovered.current = event
			const metric = metrics?.get(event.id)
			const elapsed = duration(event)
			let info = ' · ' + formatDate(event.timestamp)
			if (metric) info += ' · ' + formatBytes(metric.bytes) + (metric.after !== undefined ? ' → ' + formatBytes(metric.after) : '')
			else if (elapsed !== undefined) info += ' · ' + (event.step ? '步骤跨度 ' : '') + formatDurationMs(elapsed)
			title.current!.textContent = event.tool?.name ?? event.kind.toUpperCase()
			details.current!.textContent = info
			preview.current!.textContent = event.preview
			line.hidden = true
			tip.hidden = false
		}
		tip.style.transform = `translate3d(${Math.max(4, Math.min(width - 220, px + 50))}px, 0, 0)`
	}

	return { cursor, tooltip, title, details, preview, showHover, hideHover }
}

export function Timeline({ metrics, model, selected, matches, range, onRange, onSelect, onZoom, zoom }: Props) {
	const track = useRef<HTMLDivElement>(null)
	const gesture = useRef<{ x: number; start: number; span?: TimelineSpan; pan: boolean }>(null)
	const [width, setWidth] = useState(1000)
	const windowRange = useMemo<Range>(() => zoom ?? [0, model.size], [zoom, model.size])
	const [draft, setDraft] = useState<Range>()
	const [left, right] = windowRange
	const size = right - left
	const brush = draft ?? range
	const x = (value: number) => ((value - left) / size) * width
	const { cursor, tooltip, title, details, preview, showHover, hideHover } = useTimelineHover(width, metrics)
	useLayoutEffect(hideHover, [hideHover, model, width, zoom, metrics])

	useEffect(() => {
		const element = track.current!
		const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
		observer.observe(element)
		function wheel(e: WheelEvent) {
			if (e.ctrlKey || e.metaKey) return
			e.preventDefault()
			const rect = element.getBoundingClientRect()
			const fraction = (e.clientX - rect.left) / rect.width
			hideHover()
			onZoom(current => {
				const [start, end] = current ?? [0, model.size]
				const size = end - start
				return zoomTo(model, start + fraction * size, size * Math.exp(e.deltaY * 0.002), fraction)
			})
		}
		element.addEventListener('wheel', wheel, { passive: false })
		return () => {
			observer.disconnect()
			element.removeEventListener('wheel', wheel)
		}
	}, [model, onZoom, hideHover])

	const preferWider = !!metrics
	const bars = useMemo(
		() => layoutBars(model.spans, windowRange, width, selected, matches, preferWider),
		[model.spans, windowRange, width, selected, matches, preferWider]
	)

	function position(e: PointerEvent) {
		return Math.max(0, Math.min(width, e.clientX - track.current!.getBoundingClientRect().left))
	}
	function hit(e: PointerEvent) {
		const index = (e.target as HTMLElement).dataset.bar
		return index === undefined ? undefined : bars.targets[Number(index)]?.span
	}
	function move(e: PointerEvent) {
		const drag = gesture.current
		const px = position(e)
		if (!drag) {
			if (e.pointerType !== 'touch') showHover(px, hit(e)?.event)
			return
		}
		if (drag.pan) {
			if (zoom) onZoom(viewport(drag.start - ((px - drag.x) * size) / width, size, model.size))
		} else {
			const at = left + (px / width) * size
			setDraft([Math.min(at, drag.start), Math.max(at, drag.start)])
		}
	}
	function finish(e: PointerEvent) {
		const drag = gesture.current
		if (!drag) return
		gesture.current = null
		setDraft(undefined)
		if (Math.abs(position(e) - drag.x) < 3) {
			onRange(null)
			if ((!drag.pan || e.pointerType === 'touch') && drag.span) onSelect(drag.span.event)
		} else if (!drag.pan) {
			const at = left + (position(e) / width) * size
			onRange([Math.min(at, drag.start), Math.max(at, drag.start)])
		}
	}
	return (
		<div className={css.timeline} style={metrics ? { height: 71 } : undefined}>
			<div className={css.labels}>
				<span>Input</span>
				<span>Model</span>
				<span>Tools</span>
				{metrics && <span>Events</span>}
			</div>
			<div
				className={css.track}
				ref={track}
				role='group'
				tabIndex={0}
				onKeyDown={e => {
					const delta = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
					const scale = e.key === '-' ? 2 : e.key === '+' || e.key === '=' ? 0.5 : 1
					if (!delta && scale === 1) return
					e.preventDefault()
					onZoom(zoomTo(model, left + size * (0.5 + delta * 0.2), size * scale))
				}}
				aria-label='执行时间轴，单击定位，拖动选区，滚轮缩放，右键拖动平移'
				onPointerDown={e => {
					if (!e.isPrimary) return
					const pan = e.button === 2 || e.shiftKey || (e.pointerType === 'touch' && size < model.size)
					const px = position(e)
					gesture.current = { x: px, start: pan ? left : left + (px / width) * size, pan, span: hit(e) }
					e.currentTarget.setPointerCapture(e.pointerId)
					hideHover()
				}}
				onPointerMove={move}
				onPointerUp={finish}
				onPointerCancel={() => {
					gesture.current = null
					setDraft(undefined)
					hideHover()
				}}
				onPointerLeave={hideHover}
				onContextMenu={e => e.preventDefault()}
				onDoubleClick={() => {
					onZoom(undefined)
					onRange(null)
				}}>
				{bars.boundaries.map(px => (
					<i key={px} className={css.boundary} style={{ left: px }} />
				))}
				{bars.targets.map(({ span, count }, index) => {
					const { event } = span
					const metric = metrics?.get(event.id)
					const a = Math.max(0, x(span.start)),
						b = Math.min(width, x(span.end))
					const gap = Math.min(1, (b - a) * 0.08)
					return (
						<i
							key={event.id}
							data-bar={index}
							data-edited={metric?.after !== undefined || undefined}
							data-kind={event.kind}
							data-failed={event.tool?.status === 'failed' || undefined}
							data-current={selected === event || undefined}
							data-dim={!!((matches && !matches.has(event.id)) || (brush && !intersect(span.start, span.end, brush))) || undefined}
							className={css.bar}
							style={{
								backgroundSize: metric?.after !== undefined ? Math.max(0, 100 - (100 * metric.after) / metric.bytes) + '% 100%' : undefined,
								top: 8 + span.lane * 15,
								left: Math.min(width - 2, a + gap),
								width: Math.max(2, b - a - 2 * gap)
							}}
							aria-label={count > 1 ? count + ' 条重合记录' : undefined}
						/>
					)
				})}
				{brush && <div className={css.brush} style={{ left: x(brush[0]), width: x(brush[1]) - x(brush[0]) }} />}
				<div ref={cursor} className={css.cursor} aria-hidden='true' hidden />
			</div>
			<div ref={tooltip} role='tooltip' className={css.tooltip} hidden>
				<b ref={title} />
				<span ref={details} />
				<div ref={preview} className='truncate' />
			</div>
		</div>
	)
}
