'use client'

import { useMemo, useRef, useState, type PointerEvent } from 'react'
import { GripVertical } from 'lucide-react'
import type { TokenTimeBucket } from '@/lib/codex-session/types'

type Props = {
	data: TokenTimeBucket[]
	dateFrom?: string
	dateTo?: string
	onChange: (dateFrom?: string, dateTo?: string) => void
}

type Range = [start: number, end: number]
type Mode = 'move' | 'start' | 'end'

function clamp(n: number, min: number, max: number) {
	return Math.min(Math.max(n, min), max)
}

// Work in whole days. Only a completed gesture should query the Worker.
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
	const drag = useRef<{ mode: Mode; x: number; range: Range } | null>(null)
	const [preview, setPreview] = useState<Range>()
	const [start, end] = preview ?? selected

	function shift([left, right]: Range, mode: Mode, delta: number): Range {
		if (mode === 'start') return [clamp(left + delta, 0, right - 1), right]
		if (mode === 'end') return [left, clamp(right + delta, left + 1, count)]
		const offset = clamp(delta, -left, count - right)
		return [left + offset, right + offset]
	}
	function commit([left, right]: Range) {
		drag.current = null
		setPreview(undefined)
		if (left === 0 && right === count) onChange()
		else onChange(data[left].key, data[right - 1].key)
	}
	function begin(event: PointerEvent<HTMLElement>, mode: Mode) {
		event.stopPropagation()
		event.currentTarget.setPointerCapture(event.pointerId)
		drag.current = { mode, x: event.clientX, range: selected }
	}
	function move(event: PointerEvent<HTMLDivElement>, finish = false) {
		const current = drag.current
		if (!current) return
		const width = Math.max(event.currentTarget.getBoundingClientRect().width, 1)
		const range = shift(current.range, current.mode, Math.round((event.clientX - current.x) / width * count))
		if (finish) commit(range)
		else setPreview(range)
	}
	function jump(event: PointerEvent<HTMLDivElement>) {
		if (event.target !== event.currentTarget) return
		const rect = event.currentTarget.getBoundingClientRect()
		const center = (event.clientX - rect.left) / Math.max(rect.width, 1) * count
		commit(shift(selected, 'move', Math.round(center - (start + end) / 2)))
	}

	return <div className='relative h-12 touch-none select-none rounded-md border border-border bg-foreground/[0.018]'
		onPointerDown={jump} onPointerMove={event => move(event)} onPointerUp={event => move(event, true)}
		onPointerCancel={() => { drag.current = null; setPreview(undefined) }}>
		<svg viewBox={`0 0 ${count} 36`} width='100%' height='100%' preserveAspectRatio='none' className='pointer-events-none absolute inset-0'>
			<path d={path} fill='var(--color-brand)' fillOpacity={0.5} />
		</svg>
		<div className='pointer-events-none absolute inset-y-0 left-0 bg-background/65' style={{ width: `${start / count * 100}%` }} />
		<div className='pointer-events-none absolute inset-y-0 right-0 bg-background/65' style={{ width: `${(count - end) / count * 100}%` }} />
		<div className='border-brand bg-brand/5 absolute inset-y-0 cursor-grab border-y active:cursor-grabbing'
			style={{ left: `${start / count * 100}%`, width: `${(end - start) / count * 100}%` }} onPointerDown={event => begin(event, 'move')}>
			{(['start', 'end'] as const).map(mode => (
				<button key={mode} type='button' aria-label={mode === 'start' ? '拖动左侧把手调整起点' : '拖动右侧把手调整终点'}
					className={`absolute top-1/2 z-20 h-10 w-7 -translate-y-1/2 cursor-ew-resize touch-none outline-none focus-visible:ring-2 focus-visible:ring-brand ${mode === 'start' ? 'left-0 -translate-x-1/2' : 'right-0 translate-x-1/2'}`}
					onPointerDown={event => begin(event, mode)}
					onKeyDown={event => {
						if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
						event.preventDefault()
						commit(shift(selected, mode, event.key === 'ArrowLeft' ? -1 : 1))
					}}>
					<span className='bg-brand absolute top-1/2 left-1/2 flex h-7 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-md text-white shadow-sm'><GripVertical size={11} /></span>
				</button>
			))}
		</div>
	</div>
}
