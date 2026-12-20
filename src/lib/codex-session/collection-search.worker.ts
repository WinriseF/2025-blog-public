import { loadAudit } from './sdk'
import type { SearchCache, SearchRequest } from '@winrisef/codex-session/audit'
const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
let cache: SearchCache | undefined
let active: AbortController | undefined

// SDK 0.3.1 keys indexes by File identity. A fresh postMessage clone would miss on every search.
const files = new Map<string, File>()
type Task = (Omit<SearchRequest, 'file'> & { file?: File; key: string; version: string; id: number }) | { type: 'cancel' } | { type: 'prune'; versions: string[] }
self.onmessage = async ({ data }: MessageEvent<Task>) => {
	if ('type' in data) {
		if (data.type === 'prune') {
			const keep = new Set(data.versions)
			for (const version of files.keys()) if (!keep.has(version)) files.delete(version)
			cache?.prune(keep)
		} else active?.abort()
		return
	}
	active?.abort()
	const { signal } = (active = new AbortController())
	const file = data.file ?? files.get(data.version)
	if (!file) return self.postMessage({ id: data.id, result: null })
	if (data.file) files.set(data.version, file)
	try {
		const sdk = await loadAudit()
		if (signal.aborted) return
		cache ??= new sdk.SearchCache(memory && memory <= 4 ? 48 * 1024 ** 2 : undefined)
		const result = await sdk.searchFile({ file, query: data.query, mode: data.mode }, { cache, key: data.key, signal })
		if (!signal.aborted) self.postMessage({ id: data.id, result })
	} catch {
		if (!signal.aborted) self.postMessage({ id: data.id, result: null })
	}
}
