import { clamp } from './geometry'
import type { MaskItem, Rect } from './types'

export type Point = { x: number; y: number }
export type View = Point & { scale: number }
export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
type Size = { width: number; height: number }

export function fitView(frame: Size, image: Size): View {
	const scale = Math.min(1, frame.width / image.width, frame.height / image.height)
	return { scale, x: (frame.width - image.width * scale) / 2, y: Math.max(0, (frame.height - image.height * scale) / 2) }
}

export function centerIfFits(view: View, frame: Size, image: Size): View {
	const spareWidth = frame.width - image.width * view.scale
	const spareHeight = frame.height - image.height * view.scale
	if (spareWidth < 0 || spareHeight < 0) return view
	return { ...view, x: spareWidth / 2, y: spareHeight / 2 }
}

export function transformView(view: View, from: Point, to: Point, ratio: number, frame: Size, image: Size): View {
	const fitted = fitView(frame, image)
	const scale = clamp(view.scale * ratio, fitted.scale, 12)
	if (ratio < 1 && scale === fitted.scale) return fitted
	const factor = scale / view.scale
	const visibleX = Math.min(32, image.width * scale, frame.width / 2)
	const visibleY = Math.min(32, image.height * scale, frame.height / 2)
	return {
		scale,
		x: clamp(to.x - (from.x - view.x) * factor, visibleX - image.width * scale, frame.width - visibleX),
		y: clamp(to.y - (from.y - view.y) * factor, visibleY - image.height * scale, frame.height - visibleY)
	}
}

export function dragRect(start: Point, end: Point, image: Size): Rect {
	const x = clamp(Math.round(end.x), 0, image.width)
	const y = clamp(Math.round(end.y), 0, image.height)
	return { x: Math.min(start.x, x), y: Math.min(start.y, y), width: Math.abs(start.x - x), height: Math.abs(start.y - y) }
}

export function editRect(rect: Rect, delta: Point, handle: Handle | undefined, image: Size): Rect {
	const dx = Math.round(delta.x)
	const dy = Math.round(delta.y)
	if (!handle) return { ...rect, x: clamp(rect.x + dx, 0, image.width - rect.width), y: clamp(rect.y + dy, 0, image.height - rect.height) }
	let { x, y } = rect
	let right = x + rect.width
	let bottom = y + rect.height
	if (handle.includes('w')) x = clamp(x + dx, 0, right - 1)
	if (handle.includes('e')) right = clamp(right + dx, x + 1, image.width)
	if (handle.includes('n')) y = clamp(y + dy, 0, bottom - 1)
	if (handle.includes('s')) bottom = clamp(bottom + dy, y + 1, image.height)
	return { x, y, width: right - x, height: bottom - y }
}

// A crop can bisect an existing mark. Keep its hidden part movable back into view.
export function editInCrop(rect: Rect, delta: Point, handle: Handle | undefined, crop: Rect): Rect {
	const left = Math.min(crop.x, rect.x), top = Math.min(crop.y, rect.y)
	const width = Math.max(crop.x + crop.width, rect.x + rect.width) - left
	const height = Math.max(crop.y + crop.height, rect.y + rect.height) - top
	const moved = editRect({ ...rect, x: rect.x - left, y: rect.y - top }, delta, handle, { width, height })
	return { ...moved, x: moved.x + left, y: moved.y + top }
}

export function withMask(masks: MaskItem[], mask: MaskItem): MaskItem[] {
	const index = masks.findIndex(item => item.id === mask.id)
	if (index === -1) return [...masks, mask]
	const next = masks.slice()
	next[index] = mask
	return next
}
