import { summarizePerformance } from './performance'
import priceCatalog from '@/config/codex-api-pricing.json'
import { loadSummaries, saveSummaries } from '@/lib/local-files/storage'
import { loadAudit, loadSession, sessionError } from './sdk'
import { queryCollection, type Timeline } from './collection'
import { importSessions } from './import-sessions'
import type { ParserWorkerRequest, ParserWorkerResponse } from './types'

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
			const { result, snapshot, coverage } = await parseDetail(data.file, { onProgress })
			const cost = estimateApiCost(result.tokenUsage, priceCatalog, result.meta.models.length === 1 ? result.meta.model : undefined)
			const commandStats = { count: 0, successful: 0, failed: 0 }
			for (const process of result.processes) {
				commandStats.count += process.analysis?.commands.length ?? 0
				if (process.status === 'completed') commandStats.successful++
				if (process.status === 'failed' || process.status === 'interrupted') commandStats.failed++
			}
			const performanceMetrics = summarizePerformance(result.performance.turns)
			post({ type: 'success', result: { ...result, coverage, cost, commandStats, performanceMetrics }, snapshot })
			return
		}

		const { sources, cacheId } = data
		const { createTimeline } = await loadSession()
		const db = await createTimeline()
		timeline = db
		const cached = cacheId ? await loadSummaries(cacheId).catch(() => new Map()) : undefined
		const { sessions, failures, changed } = await importSessions(db, sources, cached, progress => {
			if (shouldReport()) post({ type: 'batch-progress', ...progress })
		})
		if (cacheId) await saveSummaries(cacheId, new Set(sessions.map(s => s.key)), changed).catch(() => {})
		post({ type: 'batch-success', result: { sessions, failures, view: queryCollection(db, {}) } })
	} catch (error) {
		post({ type: 'error', message: sessionError(error) })
	}
}
