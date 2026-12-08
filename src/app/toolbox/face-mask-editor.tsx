'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { X } from 'lucide-react'
import { absolutePath, boundPoint, defaultInk, fontSize, hasEndpoints, hitItem, isAnnotation, isFreehand, pathBounds, textBounds } from '@/lib/face-mask/annotations'
import { drawImageWithMasks } from '@/lib/face-mask/draw-mask'
import { centerIfFits, dragRect, editInCrop, fitView, transformView, withMask, type Handle, type Point, type View } from '@/lib/face-mask/interactions'
import type { LoadedImage, MaskItem, MaskStyle, Rect } from '@/lib/face-mask/types'

type Props = {
	image: LoadedImage
	masks: MaskItem[]
	brush: MaskStyle
	crop: Rect | null
	cropping: boolean
	onCrop: (rect: Rect) => void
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
	handle?: Handle | 'start' | 'tip'
	path: Point[]
	tapTarget?: MaskItem
}
const handles: Handle[] = ['nw', 'n', 'e', 'se', 's', 'sw', 'w']

function midpoint(a: Point, b: Point) {
	return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function distance(a: Point, b: Point) {
	return Math.hypot(b.x - a.x, b.y - a.y)
}

export function FaceMaskEditor({ image, masks, brush, crop, cropping, onCrop, selected, onSelect, onCommit, onDelete }: Props) {
	const frame = useRef<HTMLDivElement>(null)
	const canvas = useRef<HTMLCanvasElement>(null)
	const viewRef = useRef<View>({ x: 0, y: 0, scale: 1 })
	const [view, setView] = useState(viewRef.current)
	const pointers = useRef(new Map<number, Point>())
	const pinchStartDistance = useRef(0)
	const stroke = useRef<Stroke | null>(null)
	const pan = useRef<{ pointerId: number; startView: View } | null>(null)
	const [draft, setDraft] = useState<MaskItem | null>(null)

	const bounds = useMemo(() => crop ?? { x: 0, y: 0, width: image.width, height: image.height }, [crop, image])
	const [editing, setEditing] = useState<MaskItem | null>(null)
	const textarea = useRef<HTMLTextAreaElement>(null)
	const lastTap = useRef<{ id: string; time: number } | null>(null)

	function finishText(save: boolean) {
		if (!editing) return
		const value = textarea.current?.value ?? ''
		if (save && value.trim() && value !== editing.text) {
			const ctx = canvas.current!.getContext('2d')!
			const rect = textBounds(editing, value, ctx)
			if (editing.text) {
				const previous = textBounds(editing, editing.text, ctx)
				rect.width *= editing.width / previous.width
				rect.height *= editing.height / previous.height
			}
			onCommit({ ...editing, ...rect, text: value })
		} else if (save && !value.trim() && editing.text) onDelete()
		setEditing(null)
	}

	useLayoutEffect(() => {
		if (editing) textarea.current?.focus({ preventScroll: true })
	}, [editing])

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
		const frameSize = () => ({ width: el.clientWidth, height: el.clientHeight })
		const fit = () => changeView(fitView(frameSize(), bounds))
		fit()
		const observer = new ResizeObserver(fit)
		observer.observe(el)
		function wheel(event: WheelEvent) {
			event.preventDefault()
			if (pointers.current.size) return
			const box = el.getBoundingClientRect()
			const anchor = { x: event.clientX - box.left, y: event.clientY - box.top }
			const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1
			const size = frameSize()
			const next = transformView(viewRef.current, anchor, anchor, Math.exp(-event.deltaY * unit * 0.002), size, bounds)
			changeView(event.deltaY > 0 ? centerIfFits(next, size, bounds) : next)
		}
		el.addEventListener('wheel', wheel, { passive: false })
		return () => { observer.disconnect(); el.removeEventListener('wheel', wheel) }
	}, [bounds])

	useLayoutEffect(() => {
		const items = editing ? masks.filter(item => item.id !== editing.id) : masks
		drawImageWithMasks(canvas.current!, image.bitmap, draft && !cropping ? withMask(items, draft) : items)
	}, [draft, image, masks, editing, cropping])

	function local(event: PointerEvent) {
		const box = frame.current!.getBoundingClientRect()
		return { x: event.clientX - box.left, y: event.clientY - box.top }
	}

	function original(point: Point) {
		const { x, y, scale } = viewRef.current
		return { x: bounds.x + (point.x - x) / scale, y: bounds.y + (point.y - y) / scale }
	}

	function rememberPinchDistance() {
		if (pointers.current.size !== 2) return
		const [a, b] = pointers.current.values()
		pinchStartDistance.current = distance(a, b)
	}

	function pointerDown(event: PointerEvent<HTMLDivElement>) {
		if ((event.target as Element).closest('textarea')) return
		if (editing) { finishText(true); return }
		if (event.button !== 0 && event.button !== 2) return
		// The canvas owns this drag, including when the browser would start a native mouse drag.
		if (!(event.target as Element).closest('button')) event.preventDefault()
		const point = local(event)
		pointers.current.set(event.pointerId, point)
		event.currentTarget.setPointerCapture(event.pointerId)
		if (pointers.current.size > 1) {
			rememberPinchDistance()
			clearStroke()
			pan.current = null
			return
		}
		if (event.button === 2) {
			pan.current = { pointerId: event.pointerId, startView: viewRef.current }
			return
		}
		const p = original(point)
		const handle = (event.target as HTMLElement).closest<HTMLElement>('[data-handle]')?.dataset.handle as Stroke['handle']
		const inside = p.x >= bounds.x && p.y >= bounds.y && p.x < bounds.x + bounds.width && p.y < bounds.y + bounds.height
		const target = cropping || !inside ? undefined : masks.findLast(item => hitItem(item, p, 4 / viewRef.current.scale))
		// A different annotation tool may draw over an existing mark. A tap still selects it.
		const overlay = target && isAnnotation(brush.mode) && target.mode !== brush.mode && target.id !== selected?.id
		const mask = handle ? selected : overlay ? undefined : target
		onSelect(mask?.id ?? null)
		if (!mask && !inside) return
		stroke.current = {
			pointerId: event.pointerId, start: point, handle, isNew: !mask, dragged: false, preview: null, path: [boundPoint(p, bounds)], tapTarget: overlay ? target : undefined,
			mask: mask ?? { ...brush, unit: Math.max(0.6, Math.min(image.width, image.height) / 700),
				id: crypto.randomUUID(), source: 'manual', x: Math.floor(p.x), y: Math.floor(p.y), width: 0, height: 0 }
		}
	}

	function updatePreview(active: Stroke, point: Point) {
		// Keep the last drawable new rectangle if a release sample collapses onto its starting row or column.
		if (!active.isNew) active.preview = null
		if (distance(active.start, point) < 3) return active.preview
		active.dragged = true
		const { mask, start, handle } = active
		const scale = viewRef.current.scale
		const end = boundPoint(original(point), bounds)
		if (active.isNew && !cropping) {
			if (mask.mode === 'number' || mask.mode === 'text') return null
			if (isFreehand(mask.mode) || hasEndpoints(mask.mode)) {
				const path = active.path
				if (hasEndpoints(mask.mode)) path[1] = end
				else if (distance(path[path.length - 1], end) >= 1) path.push(end)
				if (path.length > 1) active.preview = { ...mask, ...pathBounds(path) }
				return active.preview
			}
		}
		if (handle === 'start' || handle === 'tip') {
			const path = absolutePath(mask)
			path[handle === 'start' ? 0 : 1] = end
			active.preview = { ...mask, ...pathBounds(path) }
			return active.preview
		}
		const rect = active.isNew ? dragRect(mask, end, image) :
			editInCrop(mask, { x: (point.x - start.x) / scale, y: (point.y - start.y) / scale }, handle, bounds)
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
			changeView(transformView(viewRef.current, midpoint(previous, other), midpoint(point, other), ratio, size, bounds))
		} else if (pan.current?.pointerId === event.pointerId) {
			changeView(transformView(viewRef.current, previous, point, 1, size, bounds))
		} else if (stroke.current?.pointerId === event.pointerId) {
			setDraft(updatePreview(stroke.current, point))
		}
	}

	function finishTap(gesture: Stroke) {
		const item = gesture.mask
		if (gesture.isNew && item.mode === 'number') {
			const size = Math.min(bounds.width, bounds.height, Math.ceil(fontSize(item) * 1.5))
			const number = masks.reduce((n, m) => Math.max(n, m.number ?? 0), 0) + 1
			onCommit({ ...item, number, x: Math.max(bounds.x, Math.min(bounds.x + bounds.width - size, item.x - size / 2)),
				y: Math.max(bounds.y, Math.min(bounds.y + bounds.height - size, item.y - size / 2)), width: size, height: size })
		} else if (item.mode === 'text' && (gesture.isNew || (lastTap.current?.id === item.id && performance.now() - lastTap.current.time < 450))) {
			setEditing(item)
			lastTap.current = null
		} else if (gesture.tapTarget) {
			onSelect(gesture.tapTarget.id)
			lastTap.current = { id: gesture.tapTarget.id, time: performance.now() }
		} else if (gesture.isNew && isFreehand(item.mode)) {
			const point = gesture.path[0]
			onCommit({ ...item, ...pathBounds([point, point]) })
		} else lastTap.current = { id: item.id, time: performance.now() }
	}

	function endPointer(event: PointerEvent, released: boolean) {
		const active = pointers.current
		if (!active.has(event.pointerId)) return
		if (released && active.size === 2) {
			const [a, b] = active.values()
			if (distance(a, b) < pinchStartDistance.current - 2) {
				const el = frame.current!
				changeView(centerIfFits(viewRef.current, { width: el.clientWidth, height: el.clientHeight }, bounds))
			}
		}
		active.delete(event.pointerId)
		rememberPinchDistance()
		if (stroke.current?.pointerId === event.pointerId) {
			const gesture = stroke.current
			// A browser interruption can precede mouseup. Finish the visible mouse stroke
			// without treating interruption coordinates as a new endpoint or a delete click.
			let result = event.pointerType === 'mouse' ? gesture.preview : null
			if (released) result = updatePreview(gesture, local(event))
			if (result && cropping) onCrop({ x: result.x, y: result.y, width: result.width, height: result.height })
			else if (result) onCommit(result)
			else if (released && gesture.handle === 'ne' && !gesture.dragged) onDelete()
			else if (released && !gesture.dragged && !cropping) finishTap(gesture)
			clearStroke()
		}
		if (pan.current?.pointerId === event.pointerId) pan.current = null
	}

	const selection = editing ? null : draft ?? selected
	const origin = { x: view.x - bounds.x * view.scale, y: view.y - bounds.y * view.scale }
	return (
		<div ref={frame} aria-label='图片编辑画布' className='relative min-h-0 flex-1 touch-none overflow-hidden rounded-xl bg-black/10 select-none'
			onDragStart={event => event.preventDefault()} onContextMenu={event => event.preventDefault()} onPointerDown={pointerDown} onPointerMove={pointerMove}
			onPointerUp={event => endPointer(event, true)} onLostPointerCapture={event => { if (event.target === event.currentTarget) endPointer(event, false) }} onPointerCancel={event => endPointer(event, false)}>
			<div className='absolute overflow-hidden shadow-md' style={{ left: view.x, top: view.y, width: bounds.width * view.scale, height: bounds.height * view.scale }}>
				<canvas ref={canvas} width={image.width} height={image.height} className='absolute cursor-crosshair'
					style={{ left: -bounds.x * view.scale, top: -bounds.y * view.scale, width: image.width * view.scale, height: image.height * view.scale, maxWidth: 'none' }} />
			</div>
			{cropping && <span role='status' className='pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-xs whitespace-nowrap text-white'>拖动保留区域，松开裁剪</span>}
			{editing && <textarea key={editing.id} ref={textarea} aria-label='编辑标注文字' defaultValue={editing.text} placeholder='输入文字' wrap='off'
				className='absolute z-10 resize-none rounded border border-brand bg-card/95 px-1 text-primary shadow-md'
				style={{ left: Math.max(0, Math.min((frame.current?.clientWidth ?? 0) - 180, origin.x + editing.x * view.scale)),
					top: Math.max(0, Math.min((frame.current?.clientHeight ?? 0) - 72, origin.y + editing.y * view.scale)),
					width: Math.max(180, Math.min(frame.current?.clientWidth ?? 320, editing.width * view.scale + 16)), height: Math.max(72, Math.min(160, editing.height * view.scale + 12)),
					color: editing.ink ?? defaultInk, font: Math.max(16, fontSize(editing) * view.scale) + 'px/1.25 sans-serif' }}
				onBlur={() => finishText(true)} onKeyDown={event => {
					event.stopPropagation()
					if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
					if (event.key === 'Escape' || ((event.ctrlKey || event.metaKey) && event.key === 'Enter')) {
						event.preventDefault()
						finishText(event.key !== 'Escape')
					}
				}} />}

			{selection && (
				<div className='pointer-events-none absolute outline outline-2 outline-rose-400' style={{
					left: origin.x + selection.x * view.scale, top: origin.y + selection.y * view.scale,
					width: selection.width * view.scale, height: selection.height * view.scale
				}}>
					{selection.id === selected?.id && !hasEndpoints(selection.mode) && handles.map(handle => (
						<span key={handle} data-handle={handle}
							className='pointer-events-auto absolute grid size-4 -translate-x-1/2 -translate-y-1/2 place-items-center after:size-2 after:rounded-sm after:border after:border-rose-400 after:bg-white'
							style={{ left: handle.includes('w') ? 0 : handle.includes('e') ? '100%' : '50%',
								top: handle.includes('n') ? 0 : handle.includes('s') ? '100%' : '50%', cursor: handle + '-resize' }} />
					))}
					{selection.id === selected?.id && hasEndpoints(selection.mode) && selection.points?.map((pt, i) => (
						<span key={i} data-handle={i ? 'tip' : 'start'} className='pointer-events-auto absolute size-4 -translate-x-1/2 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-rose-400 bg-white'
							style={{ left: pt.x * 100 + '%', top: pt.y * 100 + '%' }} />
					))}
					{selection.id === selected?.id && <button type='button' data-handle='ne' aria-label='删除所选标记' title='点击删除，拖动调整右上角'
						className='pointer-events-auto absolute top-0 left-full z-10 grid size-6 -translate-x-1/2 -translate-y-1/2 cursor-ne-resize place-items-center rounded-full border-2 border-rose-400 bg-card text-primary'
						style={hasEndpoints(selection.mode) ? { top: -16, left: 'calc(100% + 10px)' } : undefined}
						onClick={event => { if (event.detail === 0) onDelete() }}><X size={14} /></button>}
				</div>
			)}
		</div>
	)
}
