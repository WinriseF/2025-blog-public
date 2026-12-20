import { matchesIdentity, versionOf } from '@winrisef/codex-session/analytics'
import type { SearchMode, SearchRequest, SearchResult } from '@winrisef/codex-session/audit'
import { sameVersion } from '@/lib/codex-session/collection'
import type { SessionSummary } from '@/lib/codex-session/types'

type Hit = SearchResult & { session: SessionSummary }
export type SearchState = { done: number; total: number; failed: number; skipped: number; hits: Hit[]; running: boolean; label: string }

// One directory owns one optional index. Cancelling a query keeps the index
// available for the next query, including after a trip to the detail view.
export class SearchClient {
	private worker?: Worker
	// A new import gets new cards, even if names, sizes and timestamps match.
	private sent = new WeakSet<SessionSummary>()
	private serial = 0
	private pending?: (result: SearchResult | null) => void
	private expiry?: ReturnType<typeof setTimeout>

	constructor(private fileFor: (key: string) => Promise<File | undefined>) {}

	prune(sessions: SessionSummary[]) {
		this.worker?.postMessage({ type: 'prune', versions: sessions.map(s => versionOf(s.key, s.source)) })
	}

	private cancel() {
		this.serial++
		// The Worker suppresses replies to cancelled searches. Wake the waiting loop here.
		if (this.pending) {
			this.worker?.postMessage({ type: 'cancel' })
			this.pending(null)
			this.pending = undefined
		}
		if (this.worker) this.worker.onmessage = this.worker.onerror = this.worker.onmessageerror = null
		clearTimeout(this.expiry)
	}

	stop() {
		this.cancel()
		if (this.worker) this.expiry = setTimeout(() => this.dispose(), 180000)
	}

	dispose() {
		this.cancel()
		this.worker?.terminate()
		this.worker = undefined
		this.sent = new WeakSet()
	}

	private read(id: number, session: SessionSummary, { file, mode, query }: SearchRequest) {
		const worker = (this.worker ??= new Worker(new URL('../../../lib/codex-session/collection-search.worker.ts', import.meta.url), { type: 'module' }))
		const { key } = session
		return new Promise<SearchResult | null>((resolve, reject) => {
			this.pending = resolve
			worker.onmessage = ({ data }) => {
				if (data.id !== id) return
				if (data.result) this.sent.add(session)
				else this.sent.delete(session)
				resolve(data.result)
			}
			worker.onerror = worker.onmessageerror = reject
			worker.postMessage({ key, id, mode, query, version: versionOf(key, file), file: this.sent.has(session) ? undefined : file })
		})
	}

	async search(sessions: SessionSummary[], mode: SearchMode, query: string, update: (state: SearchState) => void) {
		this.cancel()
		const id = this.serial
		const ordered = [...sessions].sort((a, b) => a.source.size - b.source.size)
		const progress: SearchState = { done: 0, total: ordered.length, failed: 0, skipped: 0, hits: [], running: true, label: query }
		if (mode === 'identity') {
			for (const session of ordered) if (matchesIdentity(session, query)) progress.hits.push({ session, count: 1, lines: [], skipped: 0 })
			this.stop()
			return update({ ...progress, done: ordered.length, running: false })
		}

		update({ ...progress, hits: [] })
		let lastPaint = performance.now()
		try {
			// Fetch metadata in small batches but decode one file at a time.
			for (let start = 0; start < ordered.length; start += 8) {
				const batch = ordered.slice(start, start + 8)
				const files = await Promise.all(batch.map(s => this.fileFor(s.key).catch(() => undefined)))
				for (const [i, session] of batch.entries()) {
					if (id !== this.serial) return
					const file = files[i]
					const result = file && sameVersion(session.source, file) ? await this.read(id, session, { file, mode, query }) : null
					if (id !== this.serial) return
					this.pending = undefined
					if (result?.count) progress.hits.push({ ...result, session })
					if (!result) progress.failed++
					progress.skipped += result?.skipped ?? 0
					progress.done++
					if (performance.now() - lastPaint > 80) {
						update({ ...progress, hits: [...progress.hits] })
						lastPaint = performance.now()
					}
				}
			}
		} catch {
			if (id !== this.serial) return
			progress.failed += progress.total - progress.done
			this.dispose()
		}
		this.stop()
		update({ ...progress, running: false })
	}
}
