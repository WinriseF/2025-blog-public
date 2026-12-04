import { Text } from '@codemirror/state'

export { Text }
export type MarkdownSnapshot = { doc: Text; source: Blob; bom: boolean; newline: '\n' | '\r\n' }
const chunkBytes = 256 * 1024

export function markdownStatistics(doc: Text) {
	const word = /\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}])+(?:['’-](?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}])+)*/gu
	let words = 0, characters = doc.lines - 1
	for (const line of doc.iterLines()) {
		word.lastIndex = 0
		while (word.exec(line)) words++
		for (const _ of line) characters++
	}
	return { lines: doc.lines, words, characters }
}

export async function readMarkdown(source: Blob, signal?: AbortSignal): Promise<MarkdownSnapshot> {
	const chunks: Blob[] = []
	const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
	let doc = Text.empty,
		pendingCR = '',
		bom = false,
		crlf = false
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
		doc = doc.append(Text.of(text.split(/\r\n|\r|\n/)))
	}
	return { doc, source: new Blob(chunks, { type: 'text/markdown;charset=utf-8' }), bom, newline: crlf ? '\r\n' : '\n' }
}

export function markdownBlob(doc: Text, format?: Pick<MarkdownSnapshot, 'bom' | 'newline'> & Partial<Pick<MarkdownSnapshot, 'doc' | 'source'>> | null) {
	if (format?.doc && format.source && doc.eq(format.doc)) return format.source
	const parts: string[] = format?.bom ? ['\uFEFF'] : []
	// Slice at document positions, keeping surrogate pairs together across Blob parts.
	for (let start = 0; start < doc.length;) {
		let end = Math.min(start + chunkBytes, doc.length)
		if (end < doc.length && /[\uD800-\uDBFF]/.test(doc.sliceString(end - 1, end))) end++
		parts.push(doc.sliceString(start, end, format?.newline ?? '\n'))
		start = end
	}
	return new Blob(parts, { type: 'text/markdown;charset=utf-8' })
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
