import { drawImageWithMasks } from './draw-mask'
import type { LoadedImage, MaskItem, Rect } from './types'

type ExportFormat = {
	mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
	extension: 'jpg' | 'png' | 'webp'
	quality?: number
}

const EXPORT_QUALITY = 0.9
const SIZE_GROWTH_LIMIT = 1.15
const PNG_FORMAT: ExportFormat = { mimeType: 'image/png', extension: 'png' }
const WEBP_FORMAT: ExportFormat = { mimeType: 'image/webp', extension: 'webp', quality: EXPORT_QUALITY }

function normalizeImageType(type: string): ExportFormat {
	if (type === 'image/jpeg' || type === 'image/jpg') {
		return { mimeType: 'image/jpeg', extension: 'jpg', quality: EXPORT_QUALITY }
	}
	if (type === 'image/png') return PNG_FORMAT
	return WEBP_FORMAT
}

function shouldTryWebpFallback(blob: Blob, image: LoadedImage, format: ExportFormat) {
	return format.mimeType !== 'image/webp' && image.file.size > 0 && blob.size > image.file.size * SIZE_GROWTH_LIMIT
}

function toBlob(canvas: HTMLCanvasElement, format: ExportFormat) {
	return new Promise<Blob>((resolve, reject) => {
		canvas.toBlob(blob => {
			if (!blob) reject(new Error('无法生成图片文件'))
			else if (blob.type && blob.type !== format.mimeType) reject(new Error('浏览器不支持该导出格式'))
			else resolve(blob)
		}, format.mimeType, format.quality)
	})
}

function getPrivacyFileName(name: string, extension: string) {
	const baseName = name.replace(/\.[^.]+$/, '') || 'image'
	return `${baseName}-privacy.${extension}`
}

function renderMaskedCanvas(image: LoadedImage, masks: MaskItem[], crop?: Rect | null) {
	const canvas = document.createElement('canvas')
	canvas.width = image.width
	canvas.height = image.height
	drawImageWithMasks(canvas, image.bitmap, masks)

	if (crop) {
		const out = document.createElement('canvas')
		out.width = crop.width
		out.height = crop.height
		out.getContext('2d')!.drawImage(canvas, crop.x, crop.y, crop.width, crop.height, 0, 0, out.width, out.height)
		return out
	}
	return canvas
}

export async function copyMaskedImage(image: LoadedImage, masks: MaskItem[], crop?: Rect | null) {
	if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
		throw new Error('当前浏览器不支持复制图片，请下载图片')
	}
	const png = toBlob(renderMaskedCanvas(image, masks, crop), PNG_FORMAT)
	await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}

async function renderMaskedBlob(image: LoadedImage, masks: MaskItem[], crop?: Rect | null) {
	const canvas = renderMaskedCanvas(image, masks, crop)
	let format = normalizeImageType(image.type)
	let blob: Blob
	try {
		blob = await toBlob(canvas, format)
	} catch (error) {
		if (format.mimeType === PNG_FORMAT.mimeType) throw error
		format = PNG_FORMAT
		blob = await toBlob(canvas, format)
	}

	if (shouldTryWebpFallback(blob, image, format)) {
		try {
			const webp = await toBlob(canvas, WEBP_FORMAT)
			if (webp.size < blob.size) return { blob: webp, format: WEBP_FORMAT }
		} catch {
			// Keep the primary export when the browser cannot encode WebP.
		}
	}
	return { blob, format }
}

export async function downloadMaskedImage(image: LoadedImage, masks: MaskItem[], crop?: Rect | null) {
	const { blob, format } = await renderMaskedBlob(image, masks, crop)
	const url = URL.createObjectURL(blob)
	const link = document.createElement('a')
	link.href = url
	link.download = getPrivacyFileName(image.name, format.extension)
	document.body.appendChild(link)
	link.click()
	link.remove()
	URL.revokeObjectURL(url)
}
