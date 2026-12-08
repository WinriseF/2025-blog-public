'use client'

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { X } from 'lucide-react'
import { drawImageWithMasks } from '@/lib/face-mask/draw-mask'
import { centerIfFits, dragRect, editRect, fitView, transformView, withMask, type Handle, type Point, type View } from '@/lib/face-mask/interactions'
import type { LoadedImage, MaskItem, MaskStyle } from '@/lib/face-mask/types'

type Props = {
	image: LoadedImage
	masks: MaskItem[]
	brush: MaskStyle
	selected: MaskItem | undefined
	onSelect: (id: string | null) => void
	onCommit: (mask: MaskItem) => void
	onDelete: () => void
}

type Stroke = {
	pointerId: number
	start: Point
	mask: MaskItem
	isNew: boolean
	dragged: boolean
	preview: MaskItem | null
	handle?: Handle
}
const handles: Handle[] = ['nw', 'n', 'e', 'se', 's', 'sw', 'w']

function midpoint(a: Point, b: Point) {
	return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function distance(a: Point, b: Point) {
	return Math.hypot(b.x - a.x, b.y - a.y)
}

export function FaceMaskEditor({ image, masks, brush, selected, onSelect, onCommit, onDelete }: Props) {
	const frame = useRef<HTMLDivElement>(null)
	const canvas = useRef<HTMLCanvasElement>(null)
	const viewRef = useRef<View>({ x: 0, y: 0, scale: 1 })
	const [view, setView] = useState(viewRef.current)
	const pointers = useRef(new Map<number, Point>())
	const pinchStartDistance = useRef(0)
	const stroke = useRef<Stroke | null>(null)
	const pan = useRef<{ pointerId: number; startView: View } | null>(null)
	const [draft, setDraft] = useState<MaskItem | null>(null)

	function clearStroke() {
		stroke.current = null
		setDraft(null)
	}

	function changeView(next: View) {
		viewRef.current = next
		setView(next)
	}

	useEffect(() => {
		function cancelDrag(event: KeyboardEvent) {
			if (event.key !== 'Escape' || (!stroke.current && !pan.current)) return
			event.preventDefault()
			clearStroke()
			if (pan.current) {
				changeView(pan.current.startView)
				pan.current = null
			}
		}
		document.addEventListener('keydown', cancelDrag)
		return () => document.removeEventListener('keydown', cancelDrag)
	}, [])

	useLayoutEffect(() => {
		const el = frame.current!
		const bounds = () => ({ width: el.clientWidth, height: el.clientHeight })
		const fit = () => changeView(fitView(bounds(), image))
		fit()
		const observer = new ResizeObserver(fit)
		observer.observe(el)
		function wheel(event: WheelEvent) {
			event.preventDefault()
			if (pointers.current.size) return
			const box = el.getBoundingClientRect()
			const anchor = { x: event.clientX - box.left, y: event.clientY - box.top }
			const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1
			const size = bounds()
			const next = transformView(viewRef.current, anchor, anchor, Math.exp(-event.deltaY * unit * 0.002), size, image)
			changeView(event.deltaY > 0 ? centerIfFits(next, size, image) : next)
		}
		el.addEventListener('wheel', wheel, { passive: false })
		return () => { observer.disconnect(); el.removeEventListener('wheel', wheel) }
	}, [image])

	useLayoutEffect(() => {
		drawImageWithMasks(canvas.current!, image.bitmap, draft ? withMask(masks, draft) : masks)
	}, [draft, image, masks])

	function local(event: PointerEvent) {
		const box = frame.current!.getBoundingClientRect()
		return { x: event.clientX - box.left, y: event.clientY - box.top }
	}

	function original(point: Point) {
		const { x, y, scale } = viewRef.current
		return { x: (point.x - x) / scale, y: (point.y - y) / scale }
	}

	function pointerDown(event: PointerEvent<HTMLDivElement>) {
		if (event.button !== 0 && event.button !== 2) return
		// The canvas owns this drag, including when the browser would start a native mouse drag.
		if (!(event.target as Element).closest('button')) event.preventDefault()
		const point = local(event)
		pointers.current.set(event.pointerId, point)
		event.currentTarget.setPointerCapture(event.pointerId)
		if (pointers.current.size > 1) {
			if (pointers.current.size === 2) {
				const [a, b] = pointers.current.values()
				pinchStartDistance.current = distance(a, b)
			}
			clearStroke()
			pan.current = null
			return
		}
		if (event.button === 2) {
			pan.current = { pointerId: event.pointerId, startView: viewRef.current }
			return
		}
		const p = original(point)
		const handle = (event.target as HTMLElement).closest<HTMLElement>('[data-handle]')?.dataset.handle as Handle | undefined
		const mask = handle ? selected : masks.findLast(item =>
			p.x >= item.x && p.x <= item.x + item.width && p.y >= item.y && p.y <= item.y + item.height)
		onSelect(mask?.id ?? null)
		if (!mask && (p.x < 0 || p.y < 0 || p.x >= image.width || p.y >= image.height)) return
		stroke.current = {
			pointerId: event.pointerId, start: point, handle, isNew: !mask, dragged: false, preview: null,
			mask: mask ?? { ...brush, id: crypto.randomUUID(), source: 'manual', x: Math.floor(p.x), y: Math.floor(p.y), width: 0, height: 0 }
		}
	}

	function updatePreview(active: Stroke, point: Point) {
		// Keep the last drawable new rectangle if a release sample collapses onto its starting row or column.
		if (!active.isNew) active.preview = null
		if (distance(active.start, point) < 3) return active.preview
		active.dragged = true
		const { mask, start, handle } = active
		const scale = viewRef.current.scale
		const rect = active.isNew ? dragRect(mask, original(point), image) :
			editRect(mask, { x: (point.x - start.x) / scale, y: (point.y - start.y) / scale }, handle, image)
		if (rect.width && rect.height) active.preview = { ...mask, ...rect }
		return active.preview
	}

	function pointerMove(event: PointerEvent<HTMLDivElement>) {
		const active = pointers.current
		const previous = active.get(event.pointerId)
		if (!previous) return
		const point = local(event)
		active.set(event.pointerId, point)
		const size = { width: event.currentTarget.clientWidth, height: event.currentTarget.clientHeight }
		if (active.size === 2) {
			const other = [...active].find(([id]) => id !== event.pointerId)![1]
			const ratio = distance(point, other) / Math.max(1, distance(previous, other))
			changeView(transformView(viewRef.current, midpoint(previous, other), midpoint(point, other), ratio, size, image))
		} else if (pan.current?.pointerId === event.pointerId) {
			changeView(transformView(viewRef.current, previous, point, 1, size, image))
		} else if (stroke.current?.pointerId === event.pointerId) {
			setDraft(updatePreview(stroke.current, point))
		}
	}

	function endPointer(event: PointerEvent, released: boolean) {
		const active = pointers.current
		if (!active.has(event.pointerId)) return
		if (released && active.size === 2) {
			const [a, b] = active.values()
			if (distance(a, b) < pinchStartDistance.current - 2) {
				const el = frame.current!
				changeView(centerIfFits(viewRef.current, { width: el.clientWidth, height: el.clientHeight }, image))
			}
		}
		active.delete(event.pointerId)
		if (active.size === 2) {
			const [a, b] = active.values()
			pinchStartDistance.current = distance(a, b)
		}
		if (stroke.current?.pointerId === event.pointerId) {
			const gesture = stroke.current
			// A browser interruption can precede mouseup. Finish the visible mouse stroke
			// without treating interruption coordinates as a new endpoint or a delete click.
			let result = event.pointerType === 'mouse' ? gesture.preview : null
			if (released) result = updatePreview(gesture, local(event))
			if (result) onCommit(result)
			else if (released && gesture.handle === 'ne' && !gesture.dragged) onDelete()
			clearStroke()
		}
		if (pan.current?.pointerId === event.pointerId) pan.current = null
	}

	const selection = draft ?? selected
	return (
		<div ref={frame} aria-label='图片编辑画布' className='relative min-h-0 flex-1 touch-none overflow-hidden rounded-xl bg-black/10 select-none'
			onDragStart={event => event.preventDefault()} onContextMenu={event => event.preventDefault()} onPointerDown={pointerDown} onPointerMove={pointerMove}
			onPointerUp={event => endPointer(event, true)} onLostPointerCapture={event => { if (event.target === event.currentTarget) endPointer(event, false) }} onPointerCancel={event => endPointer(event, false)}>
			<canvas ref={canvas} width={image.width} height={image.height} className='absolute cursor-crosshair shadow-md'
				style={{ left: view.x, top: view.y, width: image.width * view.scale, height: image.height * view.scale, maxWidth: 'none' }} />
			{selection && (
				<div className='pointer-events-none absolute outline outline-2 outline-rose-400' style={{
					left: view.x + selection.x * view.scale, top: view.y + selection.y * view.scale,
					width: selection.width * view.scale, height: selection.height * view.scale
				}}>
					{selection.id === selected?.id && handles.map(handle => (
						<span key={handle} data-handle={handle}
							className='pointer-events-auto absolute grid size-4 -translate-x-1/2 -translate-y-1/2 place-items-center after:size-2 after:rounded-sm after:border after:border-rose-400 after:bg-white'
							style={{ left: handle.includes('w') ? 0 : handle.includes('e') ? '100%' : '50%',
								top: handle.includes('n') ? 0 : handle.includes('s') ? '100%' : '50%', cursor: handle + '-resize' }} />
					))}
					{selection.id === selected?.id && <button type='button' data-handle='ne' aria-label='删除所选遮挡' title='点击删除，拖动调整右上角'
						className='pointer-events-auto absolute top-0 left-full z-10 grid size-6 -translate-x-1/2 -translate-y-1/2 cursor-ne-resize place-items-center rounded-full border-2 border-rose-400 bg-card text-primary'
						onClick={event => { if (event.detail === 0) onDelete() }}><X size={14} /></button>}
				</div>
			)}
		</div>
	)
}
