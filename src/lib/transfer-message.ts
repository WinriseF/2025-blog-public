import { TRANSFER_LIMITS, TRANSFER_UPLOAD_CONTENT_TYPE } from './transfer-types'

export type MessageDraft = { text: string; images: File[] }

const { maxMessageBytes, maxImages } = TRANSFER_LIMITS
export const messageLimitLabel = maxMessageBytes / 1024 ** 2 + ' MB'
const imageType = /^image\/(png|jpeg|jpg|gif|webp|avif|bmp|heic|heif|tiff|jxl|x-icon|vnd\.microsoft\.icon)$/
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function imageName(name: string, type: string) {
	const stem = name
		.replace(/\.[^.]*$/, '')
		.replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e]/g, '_')
		.trim()
		.slice(0, 72)
	const suffix = type.slice(6).replace(/^(x-icon|vnd\.microsoft\.icon)$/, 'ico')
	return (stem || 'image') + '.' + (suffix === 'jpeg' && !/\.jpeg$/i.test(name) ? 'jpg' : suffix)
}

// One UTF-8 header line, followed by unmodified image bytes in order and the UTF-8 text.
function messageHeader(images: File[]) {
	if (!images.length) return ''
	const entries = images.map(({ name, type, size }) => ({ name: imageName(name, type), type, size }))
	return JSON.stringify({ version: 1, images: entries }) + '\n'
}

export function messageSize({ text, images }: MessageDraft) {
	const bytes = new Blob([messageHeader(images), text]).size
	return images.reduce((sum, image) => sum + image.size, bytes)
}

export function messageFile(text: string, images: File[]) {
	const file = images.length
		? new File([messageHeader(images), ...images, text], 'message.bin', { type: TRANSFER_UPLOAD_CONTENT_TYPE })
		: new File([text], 'message.txt', { type: 'text/plain;charset=utf-8' })
	const error = messageError(images, file.size)
	if (error) throw new Error(error)
	return file
}

export function messageError(images: File[], bytes: number) {
	if (images.length > maxImages) return `最多添加 ${maxImages} 张图片`
	if (images.some(image => !image.size || !imageType.test(image.type))) return '请添加非空的图片文件，其他格式请使用文件发送'
	if (bytes > maxMessageBytes) return `图文合计不能超过 ${messageLimitLabel}`
	if (!bytes) return '请输入文字或添加图片'
}

export function decodeMessage(bytes: Uint8Array) {
	const invalid = new Error('图文消息不完整或格式不支持')
	const end = bytes.subarray(0, 8192).indexOf(10)
	if (end < 0 || bytes.length > maxMessageBytes) throw invalid
	try {
		const header = JSON.parse(decoder.decode(bytes.subarray(0, end)))
		if (header?.version !== 1 || !Array.isArray(header.images) || !header.images.length || header.images.length > maxImages) throw invalid
		let offset = end + 1
		const images: File[] = []
		for (const { name, type, size } of header.images) {
			if (typeof name !== 'string' || typeof type !== 'string' || !imageType.test(type)) throw invalid
			if (!Number.isSafeInteger(size) || size < 1 || offset + size > bytes.length) throw invalid
			images.push(new File([bytes.slice(offset, offset + size)], imageName(name, type), { type }))
			offset += size
		}
		return { text: decoder.decode(bytes.subarray(offset)), images }
	} catch {
		throw invalid
	}
}
