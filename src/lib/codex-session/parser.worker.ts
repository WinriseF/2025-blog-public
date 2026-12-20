import { priceCoverage, type collectionQuery, type UsageIndex } from '@winrisef/codex-session/analytics'
import { restoreUsage, usageVersion } from './usage-breakdown'
import { LiveSession } from './live-session'
import priceCatalog from '@/config/codex-api-pricing.json'
import { openStatistics, cacheStats } from './statistics-cache'
import { loadAnalytics, loadAudit, loadSession, sessionError } from './sdk'
import { unchangedSelection } from './collection'
import { importSessions } from './import-sessions'
import type { ParserWorkerRequest, ParserWorkerResponse, SessionCollectionFilters, SessionSummary } from './types'

async function initialize() {
	// Share the timeline's native ESM instance for accelerated rankings.
	const [session, audit, analytics, version] = await Promise.all([loadSession(), loadAudit(), loadAnalytics(), usageVersion().catch(() => undefined)])
	return {
		version,
		analytics,
		db: await session.createTimeline(),
		timelineSnapshot: session.timelineSnapshot,
		usageBuckets: audit.usageBuckets
	}
}

const usage: UsageIndex = new Map()
let ready: ReturnType<typeof initialize> | undefined
let query: ReturnType<typeof collectionQuery> | undefined
const post = (message: ParserWorkerResponse) => self.postMessage(message)

let resident: Map<string, SessionSummary> | undefined
let live: LiveSession | undefined
// Queries during import must carry the cards for the exact index revision
// they observed. Never apply a larger ranking to an older list.
let preview: ((filters: SessionCollectionFilters, id: number) => void) | undefined
let lastProgress = -Infinity
function shouldReport() {
	const now = performance.now()
	if (now - lastProgress < 80) return false
	lastProgress = now
	return true
}

let reader: ReturnType<typeof import('@winrisef/codex-session').conversationPages> | undefined

async function readPage(file?: File, once = false) {
	if (file) {
		const session = await loadSession()
		reader = session.conversationPages(session.decodeInput(file))
	}
	if (!reader) return
	const page = await reader.next()
	if (!page.done) post({ type: 'page', page: page.value })
	if (once || page.done || page.value.end) {
		await reader.return(undefined)
		reader = undefined
	}
}

async function parseDetail(file: File, preview?: boolean) {
	// Bound the optional preview independently from the authoritative audit.
	// An unreadable preview must not prevent parsing the complete log.
	const [audit] = await Promise.all([
		loadAudit(),
		preview &&
			readPage(file, true).catch(() => {
				reader = undefined
			})
	])
	const { analyzeDetail } = audit
	const onProgress = (bytesRead: number) => {
		if (shouldReport()) post({ type: 'progress', bytesRead })
	}
	// Chrome invalidates disk-backed Files as soon as an active rollout grows.
	// Stabilize only small, opened inputs in memory, never the whole collection.
	const snapshot =
		file.size <= 8 * 1024 ** 2 ? new File([await file.arrayBuffer()], file.name, { lastModified: file.lastModified, type: file.type }) : undefined
	const { result, ...metrics } = await analyzeDetail(snapshot ?? file, {
		onProgress,
		catalog: priceCatalog,
		maxDecodedBytes: 8 * 1024 ** 3,
		maxRecordBytes: 512 * 1024 ** 2
	})
	post({ type: 'success', snapshot, result: { ...result, ...metrics } })
}

function cacheReport(hits: number, memory: number, parsed: number, stats?: { count: number; bytes: number }) {
	return { hits, memory, parsed, ...(stats ?? { count: 0, bytes: 0, unavailable: true }) }
}

// Only a fresh File crosses the channel. Closing the Worker cancels pending requests.
function reread(key: string) {
	return new Promise<File | undefined>(resolve => {
		const { port1, port2 } = new MessageChannel()
		const finish = (file?: File) => {
			clearTimeout(timeout)
			port1.close()
			resolve(file)
		}
		const timeout = setTimeout(() => finish(), 5000)
		port1.onmessage = event => finish(event.data)
		port1.onmessageerror = () => finish()
		self.postMessage({ type: 'reread', key, reply: port2 } satisfies ParserWorkerResponse, { transfer: [port2] })
	})
}

async function parseBatch(data: Extract<ParserWorkerRequest, { type: 'parse-batch' }>) {
	const { sources, force } = data
	let nextPreview = performance.now() + 160
	const current = resident
	if (!force && current && query && unchangedSelection(current, sources)) {
		const stats = await cacheStats().catch(() => undefined)
		const cache = cacheReport(0, sources.length, 0, stats)
		post({ type: 'batch-success', result: { sessions: [...current.values()], failures: [], cache, view: query(data.filters ?? {}) } })
		return
	}
	const [{ db, timelineSnapshot, usageBuckets, version, analytics }, cached] = await Promise.all([
		(ready ??= initialize()),
		openStatistics(resident, force).catch(() => undefined)
	])
	if (resident && !live) live = new LiveSession(db, timelineSnapshot)
	if (live && !sources.some(s => s.key === live?.key)) live.clear()
	lastProgress = -Infinity
	const cards: SessionSummary[] = []
	let published = 0
	let filters = data.filters ?? {}
	let queryId = 0
	if (!resident && sources.length > 1) {
		preview = (selection, id) => {
			filters = selection
			queryId = id
			published = cards.length
			nextPreview = performance.now() + 350
			post({ type: 'batch-preview', id, result: { sessions: cards, failures: [], view: analytics.queryCollection(db, filters, usage) } })
		}
	}
	const { sessions, failures, changed, hits, memory, recovered } = await importSessions(
		db,
		sources,
		cached,
		progress => {
			if (preview && cards.length > published && cards.length < sources.length && performance.now() >= nextPreview) preview(filters, queryId)
			if (shouldReport()) post({ type: 'batch-progress', ...progress })
		},
		{
			resident,
			live,
			reread,
			onEntry(entry, card, saved) {
				const buckets = restoreUsage(saved, version, card.requestCount) ?? usageBuckets(entry, card, priceCatalog)
				usage.set(card.key, buckets)
				card.estimate = priceCoverage(buckets)
				if (preview) cards.push(card)
			}
		}
	)
	const parsed = sessions.length - hits - memory
	query = analytics.collectionQuery(db, usage)
	resident = new Map(sessions.map(s => [s.key, s]))
	for (const id of usage.keys()) if (!resident.has(id)) usage.delete(id)
	if (version)
		for (const item of changed) {
			const rows = usage.get(item.card.key)
			if (rows && item.card.requestCount >= 64 && rows.length * 4 < item.card.requestCount) item.usage = { version, rows }
		}
	const stats = await cached?.save(changed).catch(() => undefined)
	const cache = { ...cacheReport(hits, memory, parsed, stats), recovered }
	preview = undefined
	post({ type: 'batch-success', result: { sessions, failures, cache, view: query(filters) } })
}

self.onmessage = async ({ data }: MessageEvent<ParserWorkerRequest>) => {
	try {
		if (data.type === 'prepare') {
			ready ??= initialize()
			// The batch handler reports any initialization failure to the UI.
			void ready.catch(() => {})
			return
		}
		if (data.type === 'query') {
			if (preview) preview(data.filters, data.id)
			else if (query) post({ type: 'view', id: data.id, view: query(data.filters) })
			return
		}
		if (data.type === 'read-page') await readPage(data.file)
		else if (data.type === 'parse') await parseDetail(data.file, data.preview)
		else await parseBatch(data)
	} catch (error) {
		preview = undefined
		const stale =
			(error instanceof DOMException && error.name === 'NotReadableError') || (error instanceof Error && 'code' in error && error.code === 'INPUT_READ')
		post({ type: 'error', message: sessionError(error), stale })
	}
}
