import type { Point } from './interactions'
import { annotationModes, type AnnotationMode, type EditorTool, type MaskItem, type Rect } from './types'

export const defaultInk = '#e11d48'
export function isAnnotation(mode: EditorTool): mode is AnnotationMode {
	return annotationModes.some(annotation => annotation === mode)
}

export function pathBounds(points: Point[]) {
	let left = points[0].x,
		right = left,
		top = points[0].y,
		bottom = top
	for (const point of points) {
		left = Math.min(left, point.x)
		right = Math.max(right, point.x)
		top = Math.min(top, point.y)
		bottom = Math.max(bottom, point.y)
	}
	const width = Math.max(1, right - left),
		height = Math.max(1, bottom - top)
	return { x: left, y: top, width, height, points: points.map(p => ({ x: (p.x - left) / width, y: (p.y - top) / height })) }
}

export function absolutePath(item: MaskItem) {
	return (item.points ?? []).map(p => ({ x: item.x + p.x * item.width, y: item.y + p.y * item.height }))
}

export function hasEndpoints(mode: EditorTool) {
	return mode === 'arrow' || mode === 'line'
}
export function isFreehand(mode: EditorTool) {
	return mode === 'pen' || mode === 'highlight'
}

function lineWidth(item: MaskItem) {
	const widths = item.mode === 'highlight' ? [10, 18, 28] : [2, 4, 7]
	return (item.unit ?? 1) * widths[(item.weight ?? 2) - 1]
}
export function fontSize(item: MaskItem) {
	return (item.unit ?? 1) * [16, 24, 36][(item.textSize ?? 2) - 1]
}

function measureTextLayout(ctx: CanvasRenderingContext2D, item: MaskItem, text: string) {
	const size = fontSize(item)
	const lineHeight = size * 1.25
	const lines = text.split('\n')
	ctx.font = size + 'px sans-serif'
	ctx.textBaseline = 'alphabetic'
	ctx.textAlign = 'left'

	let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
	lines.forEach((line, i) => {
		const metrics = ctx.measureText(line)
		if (metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent <= 0) return
		const baseline = i * lineHeight
		left = Math.min(left, -metrics.actualBoundingBoxLeft)
		right = Math.max(right, metrics.actualBoundingBoxRight)
		top = Math.min(top, baseline - metrics.actualBoundingBoxAscent)
		bottom = Math.max(bottom, baseline + metrics.actualBoundingBoxDescent)
	})
	if (top === Infinity) left = top = right = bottom = 0
	return { lines, lineHeight, left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) }
}

export function textBounds(item: MaskItem, text: string, ctx: CanvasRenderingContext2D) {
	ctx.save()
	const { width, height } = measureTextLayout(ctx, item, text)
	ctx.restore()
	return { width, height }
}

function segmentDistance(p: Point, a: Point, b: Point) {
	const dx = b.x - a.x,
		dy = b.y - a.y
	const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
	return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

function arrowHead([a, b]: Point[], width: number) {
	const angle = Math.atan2(b.y - a.y, b.x - a.x)
	const length = Math.min(width * 4, Math.hypot(b.x - a.x, b.y - a.y) * 0.45)
	return [-0.52, 0.52].map(offset => ({ x: b.x - length * Math.cos(angle + offset), y: b.y - length * Math.sin(angle + offset) }))
}

export function hitItem(item: MaskItem, p: Point, tolerance: number) {
	const { x, y, width: w, height: h, mode } = item
	const dx = p.x - x,
		dy = p.y - y
	const gap = tolerance + lineWidth(item) / 2
	if (mode === 'ellipse' || mode === 'number') {
		const rx = w / 2, ry = h / 2
		const radiusAt = (padding: number) => Math.hypot((dx - rx) / (rx + padding), (dy - ry) / (ry + padding))
		if (mode === 'number') return radiusAt(0) <= 1
		// Hollow ovals select only the band between the outer and inner ellipses.
		return radiusAt(gap) <= 1 && (rx <= gap || ry <= gap || radiusAt(-gap) >= 1)
	}
	if (hasEndpoints(mode) || isFreehand(mode)) {
		const path = absolutePath(item)
		if (path.some((point, i) => i > 0 && segmentDistance(p, path[i - 1], point) <= gap)) return true
		return mode === 'arrow' && path.length === 2 && arrowHead(path, lineWidth(item)).some(q => segmentDistance(p, path[1], q) <= gap)
	}
	if (mode === 'rectangle') return dx >= -gap && dy >= -gap && dx <= w + gap && dy <= h + gap && Math.min(dx, dy, w - dx, h - dy) <= gap
	return dx >= 0 && dy >= 0 && dx <= w && dy <= h
}

export function drawAnnotation(ctx: CanvasRenderingContext2D, item: MaskItem) {
	const { x, y, width, height, mode } = item
	ctx.save()
	ctx.strokeStyle = ctx.fillStyle = item.ink ?? defaultInk
	ctx.lineWidth = lineWidth(item)
	ctx.lineCap = ctx.lineJoin = 'round'
	if (mode === 'highlight') ctx.globalAlpha = 0.36
	ctx.beginPath()
	if (mode === 'rectangle') ctx.strokeRect(x, y, width, height)
	if (mode === 'ellipse' || mode === 'number') {
		ctx.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2)
		if (mode === 'ellipse') ctx.stroke()
		else {
			ctx.fill()
			ctx.textAlign = 'center'
			ctx.textBaseline = 'middle'
			// Keep the label legible on light and dark badge colors.
			const rgb = (item.ink ?? defaultInk)
				.slice(1)
				.match(/../g)!
				.map(hex => parseInt(hex, 16))
			ctx.fillStyle = rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 > 155 ? '#171717' : '#ffffff'
			ctx.font = 'bold ' + height * 0.62 + 'px sans-serif'
			ctx.fillText(String(item.number), x + width / 2, y + height / 2, width * 0.85)
		}
	}
	if (hasEndpoints(mode) || isFreehand(mode)) {
		const path = absolutePath(item)
		if (path.length >= 2) {
			ctx.moveTo(path[0].x, path[0].y)
			for (let i = 1; i < path.length; i++) ctx.lineTo(path[i].x, path[i].y)
			if (mode === 'arrow') {
				const [left, right] = arrowHead(path, ctx.lineWidth)
				ctx.moveTo(left.x, left.y)
				ctx.lineTo(path[1].x, path[1].y)
				ctx.lineTo(right.x, right.y)
			}
			ctx.stroke()
		}
	}
	if (mode === 'text' && item.text) {
		const layout = measureTextLayout(ctx, item, item.text)
		ctx.translate(x, y)
		ctx.scale(width / layout.width, height / layout.height)
		layout.lines.forEach((line, i) => ctx.fillText(line, -layout.left, i * layout.lineHeight - layout.top))
	}
	ctx.restore()
}

export function boundPoint(p: Point, bounds: Rect) {
	return {
		x: Math.max(bounds.x, Math.min(bounds.x + bounds.width, Math.round(p.x))),
		y: Math.max(bounds.y, Math.min(bounds.y + bounds.height, Math.round(p.y)))
	}
}
