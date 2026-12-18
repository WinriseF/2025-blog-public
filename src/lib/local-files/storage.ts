import type { CachedSession } from '@/lib/codex-session/types'
import { allowsKind, localTools, type LocalTool } from './policy'
import type { LocalHandle } from './source'

export type SavedSource = { id: string; handle: LocalHandle; path?: string }
type CachedSummary = { source: string; path: string; version: number; summary: CachedSession }

let database: Promise<IDBDatabase> | undefined
function openDatabase() {
	return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open('toolbox-local-files', 1)
		request.onupgradeneeded = () => {
			request.result.createObjectStore('sources')
			request.result.createObjectStore('session-summaries', { keyPath: ['source', 'path'] }).createIndex('source', 'source')
		}
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	}).catch(error => {
		database = undefined
		throw error
	}))
}

function value<T>(request: IDBRequest<T>) {
	return new Promise<T>((resolve, reject) => {
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	})
}

async function transaction<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => T | Promise<T>): Promise<T> {
	const tx = (await openDatabase()).transaction(stores, mode)
	const done = new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve()
		tx.onabort = () => reject(tx.error)
		tx.onerror = () => reject(tx.error)
	})
	const [result] = await Promise.all([work(tx), done])
	return result
}

export const loadSource = (tool: LocalTool) => transaction(['sources'], 'readonly', tx => value<SavedSource | undefined>(tx.objectStore('sources').get(tool)))

export async function loadRecentFiles(tool: LocalTool): Promise<SavedSource[]> {
	const row = await transaction(['sources'], 'readonly', tx =>
		value<SavedSource[] | SavedSource | undefined>(tx.objectStore('sources').get(tool))
	)
	const files = Array.isArray(row) ? row : row ? [row] : []
	return files.filter(file => allowsKind(localTools[tool].input, file.handle.kind))
}

export function updateRecentFiles(tool: LocalTool, change: (files: SavedSource[]) => Promise<SavedSource[]> | SavedSource[]) {
	// isSameEntry is async, so do the comparison outside a live IDB transaction.
	return navigator.locks.request('toolbox-recents:' + tool, async () => {
		const files = await change(await loadRecentFiles(tool))
		await transaction(['sources'], 'readwrite', tx => value(tx.objectStore('sources').put(files, tool)))
		return files
	})
}

export function rememberRecentFile(tool: LocalTool, handle: LocalHandle) {
	return updateRecentFiles(tool, async files => {
		const matches = await Promise.all(files.map(file => handle.isSameEntry(file.handle).catch(() => false)))
		const id = files[matches.indexOf(true)]?.id ?? crypto.randomUUID()
		return [{ id, handle }, ...files.filter((_, index) => !matches[index])]
	})
}

export function saveSource(tool: LocalTool, source: SavedSource | null) {
	return transaction(['sources', 'session-summaries'], 'readwrite', async tx => {
		const sources = tx.objectStore('sources')
		const previous = await value<SavedSource | undefined>(sources.get(tool))
		const next = source && previous?.id === source.id ? { ...source, path: previous.path } : source
		if (next) sources.put(next, tool)
		else sources.delete(tool)
		if (previous && previous.id !== next?.id) {
			const cache = tx.objectStore('session-summaries')
			for (const key of await value(cache.index('source').getAllKeys(previous.id))) cache.delete(key)
		}
		return next
	})
}

// Increment this when CachedSession semantics change.
const SUMMARY_VERSION = 3
export async function loadSummaries(source: string) {
	const rows = await transaction(['session-summaries'], 'readonly', tx =>
		value<CachedSummary[]>(tx.objectStore('session-summaries').index('source').getAll(source))
	)
	return new Map(rows.filter(row => row.version === SUMMARY_VERSION).map(row => [row.path, row.summary]))
}

export function saveSummaries(source: string, currentPaths: Set<string>, changed: CachedSession[]) {
	return transaction(['sources', 'session-summaries'], 'readwrite', async tx => {
		const saved = await value<SavedSource | undefined>(tx.objectStore('sources').get('codex-session'))
		if (saved?.id !== source) return
		const cache = tx.objectStore('session-summaries')
		for (const key of await value(cache.index('source').getAllKeys(source))) {
			if (!currentPaths.has((key as [string, string])[1])) cache.delete(key)
		}
		for (const summary of changed) cache.put({ source, path: summary.card.key, version: SUMMARY_VERSION, summary })
	})
}

export function saveSelectedPath(tool: LocalTool, id: string, path: string, file?: FileSystemFileHandle) {
	return transaction(['sources'], 'readwrite', async tx => {
		const store = tx.objectStore('sources')
		const source = await value<SavedSource | undefined>(store.get(tool))
		if (source?.id !== id) return
		if (source.path === path && !file) return source
		const next = { ...source, path, handle: file ?? source.handle }
		store.put(next, tool)
		return next
	})
}
