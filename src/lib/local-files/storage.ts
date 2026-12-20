import { allowsKind, localTools, type LocalTool } from './policy'
import type { LocalHandle } from './source'

export type SavedSource = { id: string; handle: LocalHandle; path?: string }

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

// Older versions bound Codex summaries to a saved directory. Remove only that
// binding and its rows, leaving recent files for the other tools intact.
export function clearLegacySessionBinding() {
	return transaction(['sources', 'session-summaries'], 'readwrite', async tx => {
		const sources = tx.objectStore('sources')
		const previous = await value<SavedSource | undefined>(sources.get('codex-session'))
		if (!previous) return
		sources.delete('codex-session')
		const cache = tx.objectStore('session-summaries')
		for (const key of await value(cache.index('source').getAllKeys(previous.id))) cache.delete(key)
	})
}
