import { restoreCard, sessionCard, type Timeline } from './collection'
import { isCompressedLog, sessionError } from './sdk'
import type { CachedSession, ImportProgress, SessionBatchFailure, SessionBatchSource, SessionSummary } from './types'

export async function importSessions(
	db: Timeline,
	sources: SessionBatchSource[],
	cache: Map<string, CachedSession> | undefined,
	report: (progress: ImportProgress & { completedFiles: number }) => void
) {
	const sessions: SessionSummary[] = []
	const failures: SessionBatchFailure[] = []
	const changed: CachedSession[] = []
	const pending: SessionBatchSource[] = []
	let totalBytes = sources.reduce((sum, s) => sum + s.file.size, 0)
	let bytesRead = 0,
		records = 0

	for (const source of sources) {
		const hit = cache?.get(source.key)
		cache?.delete(source.key)
		const card = hit && restoreCard(db, source, hit)
		if (card) {
			sessions.push(card)
			bytesRead += source.file.size
			records += card.source.recordCount
		} else pending.push(source)
	}
	const reusedFiles = sessions.length
	// Two readers may report interleaved decoded offsets. Only count physical
	// bytes once, and charge compressed files when their import finishes.
	const offsets = new Map<string, number>()
	function progress({ key, file }: SessionBatchSource, bytes?: number) {
		const compressed = isCompressedLog(file.name)
		const previous = offsets.get(key) ?? 0
		const offset = bytes === undefined ? file.size : compressed ? 0 : Math.max(previous, bytes)
		bytesRead += offset - previous
		if (bytes === undefined) offsets.delete(key)
		else offsets.set(key, offset)
		report({
			completedFiles: sessions.length + failures.length,
			totalFiles: sources.length,
			currentName: key,
			bytesRead,
			decoded: compressed ? bytes : undefined,
			totalBytes,
			records,
			reusedFiles
		})
	}
	async function run(batch: SessionBatchSource[], retry: boolean) {
		if (!batch.length) return
		const results = await db.importFiles(
			batch.map(({ key, file }) => ({ sourceId: key, input: file })),
			{
				onProgress: (index, bytes) => progress(batch[index], bytes),
				onFile(index, entry, summary) {
					const source = batch[index]
					const card = sessionCard(source, entry, summary)
					sessions.push(card)
					records += summary.recordCount
					if (cache) changed.push({ card, entry })
					progress(source)
				}
			}
		)
		const stale: SessionBatchSource[] = []
		for (const [index, result] of results.entries()) {
			if (!('error' in result)) continue
			const source = batch[index]
			const { file, handle, key } = source
			// Retry only a changed disk snapshot, once, without reparsing good files.
			if (retry && handle && result.error.code === 'INPUT_READ') {
				const latest = await handle.getFile().catch(() => undefined)
				if (latest && (latest.size !== file.size || latest.lastModified !== file.lastModified)) {
					totalBytes += latest.size - file.size
					stale.push({ ...source, file: latest })
					continue
				}
			}
			failures.push({ key, message: sessionError(result.error) })
			progress(source)
		}
		if (stale.length) await run(stale, false)
	}
	await run(pending, true)
	return { sessions, failures, changed }
}
