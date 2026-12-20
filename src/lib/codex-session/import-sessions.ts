import type { TimelineFileReport } from '@winrisef/codex-session'
import type { openStatistics } from './statistics-cache'
import type { LiveSession } from './live-session'
import { sessionCard } from '@winrisef/codex-session/analytics'
import { restoreCard, sameVersion, type Timeline } from './collection'
import { isCompressedLog, sessionError } from './sdk'
import type { CachedSession, ImportProgress, SessionBatchFailure, SessionBatchSource, SessionSummary } from './types'

type RefreshOptions = {
	resident?: Map<string, SessionSummary>
	live?: LiveSession
	onEntry?: (entry: CachedSession['entry'], card: SessionSummary, cached?: CachedSession['usage']) => void
	reread?: (key: string) => Promise<File | undefined>
}

export async function importSessions(
	db: Timeline,
	sources: SessionBatchSource[],
	cache: Map<string, CachedSession> | Awaited<ReturnType<typeof openStatistics>> | undefined,
	report: (progress: ImportProgress & { completedFiles: number }) => void,
	{ resident, live, onEntry, reread }: RefreshOptions = {}
) {
	const sessions: SessionSummary[] = []
	const failures: SessionBatchFailure[] = []
	const changed: CachedSession[] = []
	const pending: SessionBatchSource[] = []
	let totalBytes = sources.reduce((sum, s) => sum + s.file.size, 0)
	let bytesRead = 0,
		records = 0

	// Evict deleted and replaced versions before committing any new ones.
	// A failed replacement must not contribute invisible steps to the totals.
	const remaining = new Set(resident?.keys())
	const disk = cache instanceof Map ? undefined : cache
	let recovered = 0,
		hits = 0,
		memory = 0

	function publish(currentName: string, decoded?: number) {
		report({
			currentName,
			decoded,
			completedFiles: sessions.length + failures.length,
			totalFiles: sources.length,
			bytesRead,
			totalBytes,
			records,
			reusedFiles: hits + memory
		})
	}
	function reuse(card: SessionSummary) {
		sessions.push(card)
		bytesRead += card.source.size
		records += card.source.recordCount
	}

	// Decode only a small batch at once. Preserve the current relative path,
	// including when the same file is present twice under different roots.
	const width = 12
	const nextRows = (start: number) => disk?.load(sources.slice(start, start + width)).catch(() => undefined)
	let loading = nextRows(0)
	for (let i = 0; i < sources.length; i += width) {
		const rows = cache instanceof Map ? cache : await loading
		if (i + width < sources.length) loading = nextRows(i + width)
		const batch = sources.slice(i, i + width)
		for (const source of batch) {
			const previous = resident?.get(source.key)
			if (previous) {
				remaining.delete(source.key)
				if (sameVersion(previous.source, source.file)) {
					reuse(previous)
					memory++
					continue
				}
				db.remove(source.key)
			}
			const hit = rows?.get(source.key)
			const card = hit && restoreCard(db, source, hit)
			if (card && hit) {
				disk?.hit(source.key)
				hits++
				onEntry?.(hit.entry, card, hit.usage)
				reuse(card)
			} else pending.push(source)
		}
		if (disk && !resident && sessions.length) publish(batch[batch.length - 1].key)
	}
	for (const key of remaining) db.remove(key)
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
		publish(key, compressed ? bytes : undefined)
	}
	function commit(source: SessionBatchSource, entry: CachedSession['entry'], summary: TimelineFileReport) {
		const card = sessionCard(source, entry, summary)
		sessions.push(card)
		onEntry?.(entry, card)
		records += summary.recordCount
		if (cache) changed.push({ card, entry })
		progress(source)
	}
	async function run(batch: SessionBatchSource[], retry: boolean) {
		if (!batch.length) return
		const results = await db.importFiles(
			batch.map(({ key, file }) => ({ sourceId: key, input: file })),
			{
				onProgress: (index, bytes) => progress(batch[index], bytes),
				onFile(index, entry, summary) {
					commit(batch[index], entry, summary)
				}
			}
		)
		for (const [index, result] of results.entries()) {
			if (!('error' in result)) continue
			const source = batch[index]
			const { file, handle, key } = source
			// Get the current version as late as possible. Retry each stale input
			// once, in isolation, without retaining an entire batch of snapshots.
			if (retry && result.error.code === 'INPUT_READ') {
				const latest = await (handle ? handle.getFile() : reread?.(key))?.catch(() => undefined)
				if (latest && latest.name === file.name && !sameVersion(file, latest)) {
					totalBytes += latest.size - file.size
					const previousOffset = offsets.get(key) ?? 0
					if (previousOffset > latest.size) {
						bytesRead -= previousOffset - latest.size
						offsets.set(key, latest.size)
					}
					source.file = latest
					await disk?.identify(source)
					const before = sessions.length
					await run([source], false)
					if (sessions.length > before) recovered++
					continue
				}
			}
			failures.push({ key, message: sessionError(result.error) })
			progress(source)
		}
	}
	if (live && pending.length === 1) {
		const source = pending[0]
		const next = await live.read(source).catch(() => undefined)
		if (next) {
			commit(source, next.entry, next.report)
			pending.pop()
		}
	}
	await run(pending, true)
	return { sessions, failures, changed, hits, memory, recovered }
}
