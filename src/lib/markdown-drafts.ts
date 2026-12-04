import type { DocumentLocation } from '@/hooks/use-local-document'
import { fromHandle, type LocalFile } from './local-files/source'

export type MarkdownDraft = {
	id: string
	time: number
	name: string
	path?: string
	file?: FileSystemFileHandle
	directory?: FileSystemDirectoryHandle
	content: Blob
	original?: Blob
}

const lockPrefix = 'markdown-recovery:'
let session: { id: string; ready: Promise<void> } | undefined

export function draftSession() {
	if (!session) {
		const id = crypto.randomUUID()
		const ready = new Promise<void>((resolve, reject) => {
			void navigator.locks.request(lockPrefix + id, () => {
				resolve()
				// The working buffer survives route changes. The browser releases its lock on document destruction.
				return new Promise<void>(() => {})
			}).catch(reject)
		})
		session = { id, ready }
	}
	return session
}

let database: Promise<IDBDatabase> | undefined
function open() {
	return database ??= new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open('markdown-recovery', 1)
		request.onupgradeneeded = () => request.result.createObjectStore('drafts', { keyPath: 'id' })
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	}).catch(error => { database = undefined; throw error })
}

export async function listDrafts(): Promise<MarkdownDraft[]> {
	await draftSession().ready
	const store = (await open()).transaction('drafts').objectStore('drafts')
	const drafts = await new Promise<MarkdownDraft[]>((resolve, reject) => {
		const request = store.getAll()
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	})
	const { held } = await navigator.locks.query()
	const busy = new Set(held?.map(lock => lock.name))
	return drafts.filter(draft => !busy.has(lockPrefix + draft.id)).sort((a, b) => b.time - a.time)
}

async function change(write: (store: IDBObjectStore) => void) {
	await draftSession().ready
	const tx = (await open()).transaction('drafts', 'readwrite')
	return new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve()
		tx.onabort = () => reject(tx.error)
		write(tx.objectStore('drafts'))
	})
}

export const putDraft = (draft: MarkdownDraft) => change(store => { store.put(draft) })
export const removeDraft = (id: string) => change(store => { store.delete(id) })

// Recheck ownership and consume this exact version. Two recovery panels can show the same orphan.
export function consumeDraft(draft: MarkdownDraft, copy?: MarkdownDraft) {
	return navigator.locks.request(lockPrefix + draft.id, { ifAvailable: true }, async lock => {
		if (!lock) throw new Error('该草稿正在其他标签页编辑')
		let found = false
		await change(store => {
			const request = store.get(draft.id)
			request.onsuccess = () => {
				if (request.result?.time !== draft.time) return
				if (copy) store.put(copy)
				store.delete(draft.id)
				found = true
			}
		})
		if (!found) throw new Error('该草稿已被处理，请刷新页面')
	})
}

export function draftLocation(draft: MarkdownDraft): DocumentLocation {
	if (!draft.original) return { selected: null, current: null }
	const original = draft.original
	const entry: LocalFile = draft.file
		? { kind: 'file', name: draft.name, handle: draft.file, getFile: () => draft.file!.getFile() }
		: { kind: 'file', name: draft.name, reselect: 'file', getFile: async () => new File([original], draft.name) }
	const path = draft.path ?? draft.name
	const workspace = { source: draft.directory ? fromHandle(draft.directory) : entry, path }
	return { selected: { entry, path, workspace }, current: workspace }
}
