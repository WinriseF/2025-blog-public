import { sameVersion } from './collection'
import { mapLimited } from '../local-files/source'
import type { CachedSession, SessionBatchSource, SessionSummary } from './types'
import { fingerprint, packStatistics, unpackStatistics } from './statistics-codec'

export const cacheBudget = 20_000_000
const highWater = cacheBudget - 2_000_000
const lowWater = 15_000_000
// Budget for the hex key in both stores, size, timestamp and record overhead.
const overhead = 384
type Row = { id: string; bytes: number; used: number }
type Manifest = { generation: number; rows: Row[] }
const dbName = 'codex-session-statistics'

let connection: Promise<IDBDatabase> | undefined
function database() {
	return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(dbName, 1)
		request.onupgradeneeded = () => {
			request.result.createObjectStore('index')
			request.result.createObjectStore('statistics')
		}
		request.onerror = () => reject(request.error)
		request.onsuccess = () => {
			const db = request.result
			db.onversionchange = db.onclose = () => {
				db.close()
				connection = undefined
			}
			resolve(db)
		}
	}).catch(error => {
		connection = undefined
		throw error
	}))
}

// All changes (including eviction) share one transaction across tabs. A clear
// increments the generation so a Worker started earlier cannot refill the cache.
async function transaction<T>(mode: IDBTransactionMode, run: (manifest: Manifest, store: IDBObjectStore) => T) {
	const db = await database()
	return new Promise<T>((resolve, reject) => {
		const tx = db.transaction(['index', 'statistics'], mode)
		const index = tx.objectStore('index')
		const request = index.get('manifest')
		let result: T
		request.onsuccess = () => {
			const saved: Manifest | undefined = request.result
			const valid =
				saved &&
				Number.isSafeInteger(saved.generation) &&
				Array.isArray(saved.rows) &&
				saved.rows.every(row => typeof row?.id === 'string' && Number.isSafeInteger(row.bytes) && row.bytes > 0 && Number.isFinite(row.used))
			if (!valid && mode === 'readwrite') tx.objectStore('statistics').clear()
			const manifest: Manifest = valid ? saved : { generation: 0, rows: [] }
			result = run(manifest, tx.objectStore('statistics'))
			if (mode === 'readwrite') index.put(manifest, 'manifest')
		}
		tx.onabort = () => reject(tx.error)
		tx.oncomplete = () => resolve(result)
	})
}

function stats(rows: Row[]) {
	return { count: rows.length, bytes: rows.reduce((n, row) => n + row.bytes, 0) }
}
export const cacheStats = () => transaction('readonly', m => stats(m.rows))
export const clearStatistics = () =>
	transaction('readwrite', (m, store) => {
		store.clear()
		m.generation++
		m.rows = []
		return stats(m.rows)
	})

export function evictionPlan(rows: Row[], protectedIds: Set<string>) {
	let { bytes } = stats(rows)
	const remove = new Set<string>()
	if (bytes > highWater) {
		const oldest = [...rows].sort((a, b) => Number(protectedIds.has(a.id)) - Number(protectedIds.has(b.id)) || a.used - b.used)
		for (const row of oldest) {
			if (bytes <= lowWater) break
			remove.add(row.id)
			bytes -= row.bytes
		}
	}
	return remove
}

export async function openStatistics(resident?: Map<string, SessionSummary>, force = false) {
	if (!globalThis.crypto?.subtle || !globalThis.CompressionStream || !globalThis.DecompressionStream) throw new Error('统计缓存不可用')
	const manifest = await transaction('readonly', m => m)
	const known = new Set(manifest.rows.map(r => r.id))
	const versions = new Map<string, { id: string; file: File }>()
	const hits = new Set<string>()
	async function identify({ file, key }: SessionBatchSource) {
		const id = await fingerprint(file).catch(() => undefined)
		if (id) versions.set(key, { id, file })
		else versions.delete(key)
	}
	async function load(batch: SessionBatchSource[]) {
		// Fingerprint each requested batch as the previous batch is restored.
		// Unchanged files in a live directory need no disk reads.
		const candidates = resident ? batch.filter(({ file, key }) => !sameVersion(resident.get(key)?.source, file)) : batch
		await mapLimited(candidates, identify)
		const cached = new Map<string, CachedSession>()
		if (force || !known.size) return cached
		const matches: { key: string; id: string }[] = []
		for (const { key } of batch) {
			const id = versions.get(key)?.id
			if (id && known.has(id)) matches.push({ key, id })
		}
		if (!matches.length) return cached
		// Queue all reads in one active transaction. Decode available results
		// without waiting for the slowest row or retaining a second buffer array.
		const db = await database()
		const store = db.transaction('statistics', 'readonly').objectStore('statistics')
		const reads = matches.map(({ key, id }) => {
			const request = store.get(id)
			const buffer = new Promise<ArrayBuffer | undefined>(resolve => {
				request.onsuccess = () => resolve(request.result)
				request.onerror = () => resolve(undefined)
			})
			return { key, id, buffer }
		})
		await mapLimited(
			reads,
			async ({ key, id, buffer }) => {
				const bytes = await buffer
				if (!bytes) return
				const value = await unpackStatistics(id, key, bytes).catch(() => undefined)
				if (value) cached.set(key, value)
			},
			4
		)
		return cached
	}
	function hit(key: string) {
		const id = versions.get(key)?.id
		if (id) hits.add(id)
	}
	async function save(changed: CachedSession[]) {
		const writes = new Map<string, ArrayBuffer>()
		let size = 0
		await mapLimited(
			changed,
			async item => {
				const { card } = item
				const version = versions.get(card.key)
				if (!version || !sameVersion(card.source, version.file)) return
				const { id } = version
				const packed = await packStatistics(id, item).catch(() => undefined)
				if (!packed || writes.has(id)) return
				if (size + packed.byteLength + overhead > highWater) return
				size += packed.byteLength + overhead
				writes.set(id, packed)
			},
			3
		)
		const invalid = new Set<string>()
		for (const { id } of versions.values()) if (known.has(id) && !hits.has(id) && !writes.has(id)) invalid.add(id)
		if (!writes.size && !hits.size && !invalid.size) return stats(manifest.rows)
		return transaction('readwrite', (m, store) => {
			if (m.generation !== manifest.generation) return stats(m.rows)
			const rows = new Map(m.rows.map(r => [r.id, r]))
			const used = Date.now()
			for (const id of invalid) rows.delete(id)
			for (const id of hits) {
				const row = rows.get(id)
				if (row) row.used = used
			}
			for (const [id, data] of writes) rows.set(id, { id, bytes: data.byteLength + overhead, used })
			const remove = evictionPlan([...rows.values()], new Set([...hits, ...writes.keys()]))
			for (const id of remove) rows.delete(id)
			for (const { id } of m.rows) if (!rows.has(id)) store.delete(id)
			for (const [id, data] of writes) if (!remove.has(id)) store.put(data, id)
			m.rows = [...rows.values()]
			return stats(m.rows)
		})
	}
	return { load, hit, save, identify }
}
