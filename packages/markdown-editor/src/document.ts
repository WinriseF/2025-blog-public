import { Text } from '@codemirror/state'

export { Text }
export type MarkdownFormat = { bom: boolean; newline: '\n' | '\r\n' }
export type MarkdownSnapshot = MarkdownFormat & { doc: Text; source: Blob }
const chunkBytes = 256 * 1024

type Statistics = { lines: number; words: number; characters: number }
const counts = new WeakMap<Text, Statistics>()
const word = /\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}])+(?:['’-](?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}])+)*/gu

export function markdownStatistics(doc: Text): Statistics {
	const cached = counts.get(doc)
	if (cached) return cached
	let words = 0, characters = 0
	if (doc.children) {
		characters = doc.children.length - 1 // A newline joins adjacent children.
		for (const child of doc.children) {
			const result = markdownStatistics(child)
			words += result.words
			characters += result.characters
		}
	} else {
		characters = doc.lines - 1
		for (const line of doc.iterLines()) {
			while (word.exec(line)) words++
			for (const _ of line) characters++
		}
	}
	const result = { lines: doc.lines, words, characters }
	counts.set(doc, result)
	return result
}

export async function readMarkdown(source: Blob, signal?: AbortSignal): Promise<MarkdownSnapshot> {
	const chunks: Blob[] = []
	const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
	let doc = Text.empty,
		pendingCR = '',
		bom = false,
		crlf = false,
		bareLF = false,
		bareCR = false
	for (let offset = 0; offset < source.size; offset += chunkBytes) {
		signal?.throwIfAborted()
		const end = Math.min(offset + chunkBytes, source.size)
		const bytes = await source.slice(offset, end).arrayBuffer()
		signal?.throwIfAborted()
		chunks.push(new Blob([bytes]))
		let text = pendingCR + decoder.decode(bytes, { stream: end < source.size })
		if (text.includes('\0')) throw new Error('二进制文件无法在线编辑')
		if (offset === 0 && text.startsWith('\uFEFF')) {
			bom = true
			text = text.slice(1)
		}
		pendingCR = end < source.size && text.endsWith('\r') ? '\r' : ''
		if (pendingCR) text = text.slice(0, -1)
		crlf ||= text.includes('\r\n')
		bareLF ||= /(?<!\r)\n/.test(text)
		bareCR ||= /\r(?!\n)/.test(text)
		const piece = Text.of(text.split(/\r\n|\r|\n/))
		if (source.size > chunkBytes) markdownStatistics(piece)
		doc = doc.append(piece)
	}
	const newline = crlf ? '\r\n' : '\n'
	if (source.size > chunkBytes) {
		// Prepare reusable UTF-8 chunks once. With uniform line endings they also
		// form the byte-exact baseline used to detect external file changes.
		const normalized = markdownBlob(doc, { bom, newline })
		if (!bareCR && !(bareLF && crlf)) return { doc, source: normalized, bom, newline }
	}
	return { doc, source: new Blob(chunks, { type: 'text/markdown;charset=utf-8' }), bom, newline }
}

const encodedChunks = { '\n': new WeakMap<Text, Blob>(), '\r\n': new WeakMap<Text, Blob>() }

function encodeChunk(chunk: Text, newline: string) {
	const parts: string[] = []
	for (let start = 0; start < chunk.length;) {
		let end = Math.min(start + chunkBytes, chunk.length)
		if (end < chunk.length && /[\uD800-\uDBFF]/.test(chunk.sliceString(end - 1, end))) end++
		parts.push(chunk.sliceString(start, end, newline))
		start = end
	}
	return new Blob(parts)
}

function encodedText(doc: Text, newline: MarkdownSnapshot['newline']): Blob {
	const cache = encodedChunks[newline]
	const cached = cache.get(doc)
	if (cached) return cached
	let bytes: Blob
	if (doc.children && doc.length > chunkBytes) {
		const parts: BlobPart[] = []
		for (const child of doc.children) {
			if (parts.length) parts.push(newline)
			parts.push(encodedText(child, newline))
		}
		bytes = new Blob(parts)
	} else {
		bytes = encodeChunk(doc, newline)
	}
	cache.set(doc, bytes)
	return bytes
}

export function markdownBlob(doc: Text, format?: Pick<MarkdownSnapshot, 'bom' | 'newline'> & Partial<Pick<MarkdownSnapshot, 'doc' | 'source'>> | null) {
	if (format?.doc && format.source && doc.eq(format.doc)) return format.source
	const body = encodedText(doc, format?.newline ?? '\n')
	return new Blob(format?.bom ? ['\uFEFF', body] : [body], { type: 'text/markdown;charset=utf-8' })
}

async function sameFile(original: Blob, current: File) {
	if (original.size !== current.size) return false
	try {
		for (let i = 0; i < current.size; i += chunkBytes) {
			const [a, b] = await Promise.all([original, current].map(blob => blob.slice(i, i + chunkBytes).arrayBuffer()))
			const next = new Uint8Array(b)
			if (!new Uint8Array(a).every((byte, index) => byte === next[index])) return false
		}
	} catch (error) {
		// A file handle can invalidate an earlier File snapshot when another process writes to it.
		if (error instanceof DOMException && error.name === 'NotReadableError') return false
		throw error
	}
	return true
}

export async function saveMarkdown(handle: FileSystemFileHandle, doc: Text, baseline: MarkdownSnapshot) {
	return navigator.locks.request('markdown-editor:save', async () => {
		if (!(await sameFile(baseline.source, await handle.getFile()))) return null
		const source = markdownBlob(doc, baseline)
		await source.stream().pipeTo(await handle.createWritable())
		return { ...baseline, source, doc }
	})
}
