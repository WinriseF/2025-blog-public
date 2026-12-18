import { summarizePerformance } from './performance'
import priceCatalog from '@/config/codex-api-pricing.json'
import { loadSummaries, saveSummaries } from '@/lib/local-files/storage'
import { loadAudit, loadSession, sessionError } from './sdk'
import { queryCollection, sessionCard, type Timeline } from './collection'
import type { CachedSession, ParserWorkerRequest, ParserWorkerResponse, SessionBatchFailure, SessionSummary } from './types'

let timeline: Timeline | undefined
const post = (message: ParserWorkerResponse) => self.postMessage(message)

// Each Worker handles one import, then only timeline queries.
let lastProgress = -Infinity
function shouldReport() {
	const now = performance.now()
	if (now - lastProgress < 80) return false
	lastProgress = now
	return true
}

self.onmessage = async ({ data }: MessageEvent<ParserWorkerRequest>) => {
	try {
		if (data.type === 'query') {
			if (timeline) post({ type: 'view', id: data.id, view: queryCollection(timeline, data.filters) })
			return
		}
		if (data.type === 'parse') {
			const { parseDetail, estimateApiCost } = await loadAudit()
			const onProgress = (bytesRead: number) => {
				if (shouldReport()) post({ type: 'progress', bytesRead })
			}
			const { result, snapshot } = await parseDetail(data.file, { onProgress })
			const cost = estimateApiCost(result.tokenUsage, priceCatalog, result.meta.models.length === 1 ? result.meta.model : undefined)
			const commandStats = { count: 0, successful: 0, failed: 0 }
			for (const process of result.processes) {
				commandStats.count += process.analysis?.commands.length ?? 0
				if (process.status === 'completed') commandStats.successful++
				if (process.status === 'failed' || process.status === 'interrupted') commandStats.failed++
			}
			const performanceMetrics = summarizePerformance(result.performance.turns)
			post({ type: 'success', result: { ...result, cost, commandStats, performanceMetrics }, snapshot })
			return
		}

		const { sources, cacheId } = data
		const { createTimeline, timelineFile } = await loadSession()
		const db = await createTimeline()
		timeline = db
		const cached = cacheId ? await loadSummaries(cacheId).catch(() => undefined) : undefined
		const sessions: SessionSummary[] = [],
			failures: SessionBatchFailure[] = [],
			changed: CachedSession[] = []
		// Active rollouts can invalidate a disk-backed File while older logs are scanned.
		sources.sort((a, b) => b.file.lastModified - a.file.lastModified)
		let totalBytes = sources.reduce((sum, s) => sum + s.file.size, 0)
		let completed = 0,
			records = 0,
			reusedFiles = 0
		for (const [index, source] of sources.entries()) {
			const { key, relativePath, handle } = source
			let { file } = source
			const compressed = /\.(gz|zst)$/i.test(file.name)
			const onProgress = (bytes: number) => {
				if (!shouldReport()) return
				post({
					type: 'batch-progress',
					completedFiles: index,
					totalFiles: sources.length,
					currentName: relativePath ?? file.name,
					bytesRead: completed + (compressed ? 0 : bytes),
					decoded: compressed ? bytes : undefined,
					totalBytes,
					records,
					reusedFiles
				})
			}
			try {
				onProgress(0)
				const hit = cached?.get(key)
				cached?.delete(key)
				let card: SessionSummary | undefined
				if (hit?.entry?.id === key && hit.entry.size === file.size && hit.card?.key === key && hit.card.source.lastModified === file.lastModified) {
					try {
						db.put(hit.entry)
						card = hit.card
						reusedFiles++
					} catch {
						// A stale or invalid cached entry must not hide a readable file.
					}
				}
				if (!card) {
					const analysis = await db.analyze(file, { onProgress }).catch(async error => {
						if (!handle || error?.code !== 'INPUT_READ') throw error
						const latest = await handle.getFile()
						if (latest.size === file.size && latest.lastModified === file.lastModified) throw error
						totalBytes += latest.size - file.size
						file = latest
						return db.analyze(file, { onProgress })
					})
					const entry = timelineFile(key, analysis)
					card = sessionCard({ ...source, file }, entry, analysis)
					db.put(entry)
					if (cacheId) changed.push({ card, entry })
				}
				sessions.push(card)
				records += card.source.recordCount
			} catch (error) {
				failures.push({ key, name: file.name, relativePath, message: sessionError(error) })
			}
			completed += file.size
		}
		if (cacheId) await saveSummaries(cacheId, new Set(sessions.map(s => s.key)), changed).catch(() => {})
		post({ type: 'batch-success', result: { sessions, failures, view: queryCollection(db, {}) } })
	} catch (error) {
		post({ type: 'error', message: sessionError(error) })
	}
}
