export async function gzip(source: Blob, signal?: AbortSignal) {
	signal?.throwIfAborted()
	if (typeof CompressionStream === 'undefined') throw new Error('此浏览器不支持 Gzip，请使用 JSONL 格式')
	return new Response(source.stream().pipeThrough(new CompressionStream('gzip'), { signal })).blob()
}

// Progress totals use the selected files' sizes, while JSONL parsing reads expanded bytes.
export function sourceProgress(source: File, expanded: File, bytesRead: number) {
	if (source === expanded) return bytesRead
	return expanded.size ? Math.floor((bytesRead / expanded.size) * source.size) : source.size
}

export async function openSessionFile(file: File, signal?: AbortSignal) {
	if (!/\.jsonl\.gz$/i.test(file.name)) return file
	const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader()
	const parts: Blob[] = []
	let bytes = 0
	try {
		while (true) {
			signal?.throwIfAborted()
			const chunk = await reader.read()
			if (chunk.done) break
			bytes += chunk.value.byteLength
			if (bytes > 2 ** 31) throw new Error('单个解压文件不能超过 2 GiB')
			parts.push(new Blob([chunk.value]))
		}
	} finally {
		await reader.cancel().catch(() => {})
	}
	return new File(parts, file.name.slice(0, -3), { lastModified: file.lastModified, type: 'application/x-ndjson' })
}
