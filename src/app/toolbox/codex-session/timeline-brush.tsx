'use client'

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { GripVertical } from 'lucide-react'
import type { TokenTimeBucket } from '@/lib/codex-session/types'

type Props = {
	data: TokenTimeBucket[]
	dateFrom?: string
	dateTo?: string
	onChange: (dateFrom?: string, dateTo?: string) => void
}

type Range = [start: number, end: number]
type Mode = 'move' | 'start' | 'end' | 'draw'

function clamp(n: number, min: number, max: number) {
	return Math.min(Math.max(n, min), max)
}

// Keep fractional positions while dragging. The right edge is exclusive.
function shift([left, right]: Range, mode: Exclude<Mode, 'draw'>, delta: number, count: number): Range {
	if (mode === 'start') return [clamp(left + delta, 0, right - 1), right]
	if (mode === 'end') return [left, clamp(right + delta, left + 1, count)]
	const offset = clamp(delta, -left, count - right)
	return [left + offset, right + offset]
}

export function TimelineBrush({ data, dateFrom, dateTo, onChange }: Props) {
	const count = data.length
	const path = useMemo(() => {
		const max = data.reduce((n, day) => Math.max(n, day.total), 1)
		return data.map(({ total }, x) => total ? `M${x} 34v-${Math.max(2, total / max * 30)}h1V34z` : '').join('')
	}, [data])
	const selected = useMemo<Range>(() => {
		const first = dateFrom ? data.findIndex(day => day.key >= dateFrom) : 0
		const start = first < 0 ? count - 1 : first
		const end = dateTo ? data.findLastIndex(day => day.key <= dateTo) + 1 : count
		return [start, Math.max(start + 1, end)]
	}, [data, count, dateFrom, dateTo])
	const track = useRef<HTMLDivElement>(null)
	const drag = useRef<AbortController | null>(null)
	useEffect(() => () => drag.current?.abort(), [])
	const [preview, setPreview] = useState<Range>()
	const [start, end] = preview ?? selected
	const full = selected[1] - selected[0] === count
	const left = `${start / count * 100}%`
	const right = `${(count - end) / count * 100}%`
	const center = `${(start + end) / (2 * count) * 100}%`
	const firstDay = data[Math.round(start)].key
	const lastDay = data[Math.round(end) - 1].key

	function commit([from, to]: Range) {
		const first = Math.round(from)
		const last = Math.round(to)
		if (first === selected[0] && last === selected[1]) return
		if (first === 0 && last === count) onChange()
		else onChange(data[first].key, data[last - 1].key)
	}

	function begin(event: ReactPointerEvent<HTMLElement>, mode: Mode) {
		event.stopPropagation()
		const bar = track.current
		if (!bar || event.button !== 0 || !event.isPrimary || drag.current || count < 2) return
		const rect = bar.getBoundingClientRect()
		const step = (rect.width - 2 * bar.clientLeft) / count
		if (step <= 0) return
		event.preventDefault()
		const { pointerId, clientX: origin } = event
		const mouse = event.pointerType === 'mouse'
		const anchor = (origin - rect.left - bar.clientLeft) / step
		event.currentTarget.setPointerCapture(pointerId)
		const controller = new AbortController()
		drag.current = controller
		if (mode !== 'draw') setPreview(selected)

		// The last pointer sample must survive capture loss and a delayed React render.
		let last: Range | undefined
		function rangeAt(x: number): Range | undefined {
			const delta = (x - origin) / step
			if (mode !== 'draw') return shift(selected, mode, delta, count)
			if (Math.abs(x - origin) < 3) return
			const day = clamp(Math.floor(anchor), 0, count - 1)
			const cursor = anchor + delta
			return delta > 0 ? [day, clamp(cursor + 0.5, day + 1, count)] : [clamp(cursor - 0.5, 0, day), day + 1]
		}

		function finish(range?: Range) {
			controller.abort()
			drag.current = null
			setPreview(undefined)
			if (range) commit(range)
		}

		function move(e: PointerEvent) {
			if (e.pointerId !== pointerId) return
			if (mouse && !(e.buttons & 1)) return finish(last)
			last = rangeAt(e.clientX)
			setPreview(last)
		}

		function release(e: PointerEvent) {
			if (e.pointerId !== pointerId) return
			// Some releases report the press coordinate after a fast drag.
			const range = e.clientX === origin && last ? last : rangeAt(e.clientX)
			if (range) return finish(range)
			// A click outside the selection recenters it without changing its span.
			finish(shift(selected, 'move', Math.round(anchor - (selected[0] + selected[1]) / 2), count))
		}

		function interrupt() {
			// A cancelled touch can be a vertical page scroll.
			finish(mouse ? last : undefined)
		}

		// A lost capture can precede the final movement. Keep listening until release.
		const options = { capture: true, signal: controller.signal }
		window.addEventListener('pointermove', move, options)
		window.addEventListener('pointerup', release, options)
		window.addEventListener('pointercancel', e => {
			if (e.pointerId === pointerId) interrupt()
		}, options)
		window.addEventListener('lostpointercapture', e => {
			if (mouse && e.pointerId === pointerId && !e.buttons) finish(last)
		}, options)
		window.addEventListener('blur', interrupt, { signal: controller.signal })
		window.addEventListener('keydown', e => { if (e.key === 'Escape') finish() }, options)
	}

	return <div ref={track} data-click-effect='off' className={`relative h-12 touch-pan-y select-none rounded-md border border-border bg-primary/[0.018] ${count > 1 ? 'cursor-crosshair' : ''}`}
		onPointerDown={event => begin(event, 'draw')}>
		<svg viewBox={`0 0 ${count} 36`} width='100%' height='100%' preserveAspectRatio='none' className='pointer-events-none absolute inset-0'>
			<path d={path} fill='var(--color-brand)' fillOpacity={0.5} />
		</svg>
		<div className='pointer-events-none absolute inset-y-0 left-0 bg-bg/65' style={{ width: left }} />
		<div className='pointer-events-none absolute inset-y-0 right-0 bg-bg/65' style={{ width: right }} />
		<div className='pointer-events-none border-brand bg-brand/5 absolute inset-y-0 border-y' style={{ left, right }} />
		{count > 1 && <div onPointerDown={event => begin(event, full ? 'draw' : 'move')}
			className={`absolute inset-y-0 ${full ? '' : 'cursor-grab active:cursor-grabbing'}`}
			style={{
				// Separate the hit targets even when a single day is narrower than a grip.
				left: `clamp(0px, min(${left}, ${center} - 20px), 100% - 40px)`,
				width: `max(40px, ${(end - start) / count * 100}%)`
			}}>
			{(['start', 'end'] as const).map(mode => (
				<button key={mode} onPointerDown={event => begin(event, mode)} type='button' aria-label={mode === 'start' ? '拖动左侧把手调整起点' : '拖动右侧把手调整终点'}
					className={`absolute top-1/2 z-20 h-11 w-7 -translate-y-1/2 cursor-ew-resize touch-none outline-none focus-visible:ring-2 focus-visible:ring-brand ${mode === 'start' ? 'left-0 -translate-x-1/2' : 'right-0 translate-x-1/2'}`}
					onKeyDown={event => {
						if (drag.current || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
						event.preventDefault()
						commit(shift(selected, mode, event.key === 'ArrowLeft' ? -1 : 1, count))
					}}>
					<span className='bg-brand absolute top-1/2 left-1/2 flex h-7 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-md text-white shadow-sm'><GripVertical size={11} /></span>
				</button>
			))}
		</div>}
		{preview && <span className='pointer-events-none absolute bottom-full z-30 mb-1 -translate-x-1/2 rounded-md bg-primary px-2 py-1 text-[11px] whitespace-nowrap text-bg shadow-sm tabular-nums'
			style={{ left: `clamp(5rem, ${center}, 100% - 5rem)` }}>
			{firstDay === lastDay ? firstDay : firstDay + ' — ' + lastDay}
		</span>}
	</div>
}
