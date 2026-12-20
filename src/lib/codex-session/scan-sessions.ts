import { mapLimited, yieldToPage, type LocalEntry, type LocalFile, type LocalDirectory } from '../local-files/source'
import { isSessionLog } from './sdk'
import type { SessionBatchSource, SessionBatchFailure } from './types'

type Folder = { directory: LocalDirectory; prefix: string }
type Candidate = { file: LocalFile; key: string }

// Enumerate sibling dates concurrently. Only open recognized logs and bound
// outstanding File requests independently of the directory fan-out.
export async function scanSessions(source: LocalEntry, signal: AbortSignal, progress: (count: number) => void) {
	const folders: Folder[] = []
	const files = new Map<string, LocalFile>()
	const sources: SessionBatchSource[] = []
	const failures: SessionBatchFailure[] = []
	let ignoredFiles = 0
	let discovered = 0
	let lastUpdate = 0
	const pending: Candidate[] = []

	async function flush() {
		const batch = pending.splice(0)
		await mapLimited(batch, async ({ file, key }) => {
			signal.throwIfAborted()
			try {
				const snapshot = await file.getFile().catch(error => {
					if (signal.aborted || !(error instanceof DOMException) || error.name !== 'NotReadableError') throw error
					return file.getFile()
				})
				files.set(key, file)
				sources.push({ key, file: snapshot, handle: file.handle })
			} catch (error) {
				failures.push({ key, message: error instanceof Error ? error.message : '文件读取失败' })
			}
		})
		signal.throwIfAborted()
	}

	function visit(entry: LocalEntry, prefix: string) {
		const key = prefix + entry.name
		if (entry.kind === 'directory') folders.push({ directory: entry, prefix: key + '/' })
		else if (!isSessionLog(entry.name)) ignoredFiles++
		else {
			pending.push({ key, file: entry })
			if (++discovered === 1 || performance.now() - lastUpdate >= 80) {
				lastUpdate = performance.now()
				progress(discovered)
			}
		}
	}

	signal.throwIfAborted()
	if (source.kind === 'file') visit(source, '')
	else folders.push({ directory: source, prefix: '' })

	let cursor = 0
	let reading: Promise<void> | undefined
	while (cursor < folders.length) {
		const group = folders.slice(cursor, cursor + 8)
		cursor += group.length
		await Promise.all(
			group.map(async ({ directory, prefix }) => {
				let count = 0
				for await (const entry of directory.entries()) {
					signal.throwIfAborted()
					visit(entry, prefix)
					if (pending.length >= 64) {
						reading ??= flush().finally(() => {
							reading = undefined
						})
						await reading
					}
					if (++count % 256 === 0) await yieldToPage()
				}
			})
		)
	}
	if (pending.length) await flush()
	signal.throwIfAborted()
	// Show recent sessions first even when directory enumeration finishes out of order.
	sources.sort((a, b) => b.file.lastModified - a.file.lastModified || a.key.localeCompare(b.key))
	return { files, sources, failures, ignoredFiles }
}
