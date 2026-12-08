import { drawAnnotation, isAnnotation } from './annotations'
import { DEFAULT_STICKER } from './stickers'
import type { MaskItem } from './types'

function getPixelSize(mask: MaskItem, minimum: number, cells: number) {
	return Math.max(minimum, Math.min(mask.width, mask.height) / cells)
}

function drawPixelMask(ctx: CanvasRenderingContext2D, source: CanvasImageSource, mask: MaskItem) {
	const blur = mask.mode === 'blur'
	const pixelSize = blur ? getPixelSize(mask, 18, 12) * (mask.blurStrength / 2) : getPixelSize(mask, 12, 10) * (mask.mosaicSize / 2)
	const { x, y, width, height } = mask
	const sample = document.createElement('canvas')
	sample.width = Math.max(1, Math.floor(width / pixelSize))
	sample.height = Math.max(1, Math.floor(height / pixelSize))
	const sampleCtx = sample.getContext('2d')
	if (!sampleCtx) return
	sampleCtx.drawImage(source, x, y, width, height, 0, 0, sample.width, sample.height)

	ctx.save()
	if (blur) {
		ctx.beginPath()
		ctx.rect(x, y, width, height)
		ctx.clip()
	}
	ctx.imageSmoothingEnabled = blur
	ctx.drawImage(sample, x, y, width, height)
	if (blur) {
		ctx.fillStyle = 'rgba(255, 255, 255, 0.2)'
		ctx.fillRect(x, y, width, height)
	}
	ctx.restore()
}

function drawEmoji(ctx: CanvasRenderingContext2D, mask: MaskItem) {
	const emoji = mask.emoji || DEFAULT_STICKER.emoji
	const fontSize = Math.max(18, Math.min(mask.width, mask.height) * 0.72)

	ctx.save()
	ctx.beginPath()
	ctx.rect(mask.x, mask.y, mask.width, mask.height)
	ctx.clip()
	ctx.textAlign = 'center'
	ctx.textBaseline = 'middle'
	ctx.font = `${fontSize}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`
	ctx.fillText(emoji, mask.x + mask.width / 2, mask.y + mask.height / 2 + fontSize * 0.03)
	ctx.restore()
}

export function drawMaskItem(ctx: CanvasRenderingContext2D, source: CanvasImageSource, mask: MaskItem) {
	if (isAnnotation(mask.mode)) return drawAnnotation(ctx, mask)
	if (mask.mode === 'solid') {
		ctx.fillStyle = mask.color
		ctx.fillRect(mask.x, mask.y, mask.width, mask.height)
		return
	}
	if (mask.mode === 'mosaic' || mask.mode === 'blur') return drawPixelMask(ctx, source, mask)
	if (mask.imageSticker) {
		const { bitmap } = mask.imageSticker
		const scale = Math.min(mask.width / bitmap.width, mask.height / bitmap.height)
		const width = bitmap.width * scale
		const height = bitmap.height * scale
		ctx.drawImage(bitmap, mask.x + (mask.width - width) / 2, mask.y + (mask.height - height) / 2, width, height)
		return
	}
	drawEmoji(ctx, mask)
}

export function drawImageWithMasks(canvas: HTMLCanvasElement, source: CanvasImageSource, masks: MaskItem[]) {
	const ctx = canvas.getContext('2d')
	if (!ctx) throw new Error('无法初始化画布')

	ctx.clearRect(0, 0, canvas.width, canvas.height)
	ctx.imageSmoothingEnabled = true
	ctx.filter = 'none'
	ctx.drawImage(source, 0, 0, canvas.width, canvas.height)

	for (const mask of masks) {
		drawMaskItem(ctx, canvas, mask)
	}
}
