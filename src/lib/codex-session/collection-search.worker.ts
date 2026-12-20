import { loadAudit } from './sdk'
import type { SearchCache, SearchRequest } from '@winrisef/codex-session/audit'
const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
let cache: SearchCache | undefined
let active: AbortController | undefined

type Task = (SearchRequest & { key: string; id: number }) | { type: 'cancel' } | { type: 'prune'; versions: string[] }
self.onmessage = async ({ data }: MessageEvent<Task>) => {
	if ('type' in data) {
		if (data.type === 'prune') cache?.prune(new Set(data.versions))
		else active?.abort()
		return
	}
	active?.abort()
	const { signal } = (active = new AbortController())
	try {
		const sdk = await loadAudit()
		if (signal.aborted) return
		cache ??= new sdk.SearchCache(memory && memory <= 4 ? 48 * 1024 ** 2 : undefined)
		const result = await sdk.searchFile(data, { cache, key: data.key, signal })
		if (!signal.aborted) self.postMessage({ id: data.id, result })
	} catch {
		if (!signal.aborted) self.postMessage({ id: data.id, result: null })
	}
}
