export type TextSnapshot = { content: string; raw: string; bom: boolean; newline: '\n' | '\r\n' }
export const TEXT_LIMIT = 2 * 1024 * 1024

export async function decodeText(file: Blob, limit = TEXT_LIMIT): Promise<TextSnapshot> {
	if (file.size > limit) throw new Error('文件超过 2 MiB 预览和编辑限制')
	const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer())
	if (raw.includes('\0')) throw new Error('二进制文件无法在线编辑')
	const bom = raw.startsWith('\uFEFF')
	return { raw, bom, newline: raw.includes('\r\n') ? '\r\n' : '\n', content: (bom ? raw.slice(1) : raw).replace(/\r\n|\r/g, '\n') }
}

export async function saveTextSnapshot(
	handle: FileSystemFileHandle,
	content: string,
	baseline: TextSnapshot,
	limit = TEXT_LIMIT
): Promise<TextSnapshot | null> {
	const current = await decodeText(await handle.getFile(), limit)
	if (current.raw !== baseline.raw) return null
	const raw = (baseline.bom ? '\uFEFF' : '') + content.replace(/\r\n|\r|\n/g, baseline.newline)
	const bytes = new TextEncoder().encode(raw)
	if (bytes.length > limit) throw new Error('文件超过 2 MiB 编辑限制')
	const writable = await handle.createWritable()
	try {
		await writable.write(bytes)
		await writable.close()
	} catch (error) {
		await writable.abort().catch(() => {})
		throw error
	}
	return { ...baseline, raw, content }
}
