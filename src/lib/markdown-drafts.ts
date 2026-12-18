import { documentId } from './markdown-id'
import type { DocumentLocation } from '@/hooks/use-local-document'
import { fromHandle, type LocalFile } from './local-files/source'
import { markdownBlob, readMarkdown, Text, type MarkdownFormat } from '@winrisef/markdown-editor/document'
import type { PendingBlock } from '@winrisef/markdown-editor/block-edit'

export type MarkdownDraft = {
	bookId?: string
	id: string
	time: number
	name: string
	path?: string
	file?: FileSystemFileHandle
	directory?: FileSystemDirectoryHandle
	content: Blob
	original?: Blob
	format?: MarkdownFormat
	sourceId?: string
	pending?: PendingBlock
}

export type DraftSummary = Pick<MarkdownDraft, 'id' | 'name' | 'path' | 'time' | 'bookId'> & { bytes: number; size: number }

export function draftSummary(draft: MarkdownDraft): DraftSummary {
	const {id, name, path, time, bookId} = draft
	return { id, name, path, time, bookId, bytes: draftBytes(draft), size: draft.content.size }
}

const maxDrafts = 10
const maxDraftBytes = 64 * 1024 * 1024
const maxAge = 30 * 24 * 60 * 60 * 1000
const retentionLock = 'markdown-draft-retention'

export function watchRemovedDrafts(remove: (ids: string[]) => void) {
	if (typeof BroadcastChannel === 'undefined') return () => {}
	const channel = new BroadcastChannel(retentionLock)
	channel.onmessage = event => remove(event.data)
	return () => channel.close()
}

function notifyRemoved(ids: string[]) {
	if (!ids.length || typeof BroadcastChannel === 'undefined') return
	const channel = new BroadcastChannel(retentionLock)
	channel.postMessage(ids)
	channel.close()
}
const exitPrefix = 'markdown-exit:'
let exitKey: string | undefined
let hasExitBackup = false

// A fixed set of exit slots bounds synchronous backups even when IndexedDB is unavailable.
// Hold the slot lock until the browser destroys the document.
function holdTabLock(name: string, ifAvailable = false) {
	return new Promise<boolean>((resolve, reject) => {
		void navigator.locks.request(name, { ifAvailable }, lock => {
			resolve(!!lock)
			if (lock) return new Promise<void>(() => {})
		}).catch(reject)
	})
}

async function reserveExitSlot() {
	const slots = Array.from({ length: maxDrafts }, (_, index) => {
		const key = exitPrefix + index
		const raw = localStorage.getItem(key)
		return { key, time: raw ? (JSON.parse(raw) as ExitDraft).time : 0 }
	}).sort((a, b) => a.time - b.time)
	for (const { key } of slots) {
		if (await holdTabLock('markdown-slot:' + key, true)) { exitKey = key; return }
	}
}

const lockPrefix = 'markdown-recovery:'
let session: { id: string; ready: Promise<void> } | undefined

export function draftSession() {
	if (!session) {
		const id = documentId()
		const ready = holdTabLock(lockPrefix + id).then(() => reserveExitSlot().catch(() => {}))
		session = { id, ready }
	}
	return session
}

function result<T>(request: IDBRequest<T>) {
	return new Promise<T>((resolve, reject) => {
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	})
}

let database: Promise<IDBDatabase> | undefined
function open() {
	if (!database) {
		const request = indexedDB.open('markdown-recovery', 2)
		request.onupgradeneeded = event => {
			const db = request.result
			const summaries = db.createObjectStore('summaries', { keyPath: 'id' })
			if (!event.oldVersion) db.createObjectStore('drafts', { keyPath: 'id' })
			else {
				// Index existing unsaved work without decoding the blobs.
				const cursor = request.transaction!.objectStore('drafts').openCursor()
				cursor.onsuccess = () => {
					if (!cursor.result) return
					summaries.put(draftSummary(cursor.result.value))
					cursor.result.continue()
				}
			}
		}
		database = result(request).catch(error => { database = undefined; throw error })
	}
	return database
}

type ExitDraft = Pick<MarkdownDraft, 'id' | 'time' | 'name' | 'path' | 'sourceId' | 'pending' | 'bookId'> & {
	baseTime?: number
	from: number
	to: number
	insert: string
	bom: boolean
	newline: '\n' | '\r\n'
	deleted: boolean
}

// Only the page-exit path uses synchronous storage. Usually just the last few edits differ.
export function backupOnExit(draft: Omit<ExitDraft, 'from' | 'to' | 'insert' | 'baseTime'>, text: string, base?: { time: number; text: string }) {
	let from = 0, suffix = 0
	const original = base?.text ?? ''
	const limit = Math.min(original.length, text.length)
	while (from < limit && original.charCodeAt(from) === text.charCodeAt(from)) from++
	while (suffix < limit - from && original.charCodeAt(original.length - suffix - 1) === text.charCodeAt(text.length - suffix - 1)) suffix++
	const backup: ExitDraft = { ...draft, baseTime: base?.time, from, to: original.length - suffix, insert: text.slice(from, text.length - suffix) }
	if (!exitKey) throw new Error('浏览器暂时无法分配退出备份空间')
	localStorage.setItem(exitKey, JSON.stringify(backup))
	hasExitBackup = true
}

export function clearExitBackup() {
	if (!exitKey || !hasExitBackup) return
	localStorage.removeItem(exitKey)
	hasExitBackup = false
}

async function recoverExitBackups(onError: () => void) {
	const unavailable = new Set<string>()
	let keys: string[]
	try { keys = Object.keys(localStorage) } catch { onError(); return unavailable }
	for (const key of keys.filter(key => key.startsWith(exitPrefix))) {
		const raw = localStorage.getItem(key)
		if (!raw) continue
		let backup: ExitDraft
		try { backup = JSON.parse(raw) } catch { onError(); continue }
		const id = backup.id
		const recover = () => navigator.locks.request(lockPrefix + id, { ifAvailable: true }, async lock => {
			if (!lock || localStorage.getItem(key) !== raw) return
			if (backup.time < Date.now() - maxAge) { localStorage.removeItem(key); return }
			const store = (await open()).transaction('drafts').objectStore('drafts')
			const previous: MarkdownDraft | undefined = await result(store.get(id))
			if (!previous || previous.time < backup.time) {
				if (backup.deleted) await removeDraft(id)
				else {
					if (backup.baseTime !== undefined && backup.baseTime !== previous?.time) throw new Error('草稿基线已改变')
					const base = backup.baseTime === undefined ? '' : (await readMarkdown(previous!.content)).doc.toString()
					const text = base.slice(0, backup.from) + backup.insert + base.slice(backup.to)
					const content = markdownBlob(Text.of(text.split('\n')), backup)
					await putDraft({ ...(previous?.sourceId === backup.sourceId ? previous : undefined),
						id, time: backup.time, bookId: backup.bookId, sourceId: backup.sourceId, name: backup.name, path: backup.path, pending: backup.pending, content,
							format: { bom: backup.bom, newline: backup.newline } })
				}
			}
			if (localStorage.getItem(key) === raw) localStorage.removeItem(key)
		})
		try {
			if (key === exitKey) await recover()
			else await navigator.locks.request('markdown-slot:' + key, { ifAvailable: true }, lock => lock ? recover() : undefined)
		} catch { unavailable.add(id); onError() }
	}
	return unavailable
}

export async function listDrafts(onError = () => {}): Promise<DraftSummary[]> {
	await draftSession().ready
	const unavailable = await recoverExitBackups(onError)
	const available = await retainDrafts()
	return available.filter(draft => !unavailable.has(draft.id))
}

// The callback may await requests on this transaction. Resolve only after commit.
async function change<T>(write: (store: IDBObjectStore) => T | Promise<T>): Promise<T> {
	const tx = (await open()).transaction(['drafts', 'summaries'], 'readwrite')
	const done = new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve()
		tx.onabort = () => reject(tx.error)
	})
	try {
		const value = await write(tx.objectStore('drafts'))
		await done
		return value
	} catch (error) {
		try { tx.abort() } catch { /* Already aborted by IndexedDB. */ }
		await done.catch(() => {})
		throw error
	}
}

function draftBytes(draft: MarkdownDraft) {
	const pending = draft.pending
	return draft.content.size + (draft.original?.size ?? 0) + (pending ? 2 * (pending.source.length + pending.value.length) : 0)
}

// Serialize ownership changes and capacity decisions across tabs. Blobs expose
// their sizes without reading the file contents into memory.
async function retainDrafts(incoming?: MarkdownDraft) {
	await draftSession().ready
	if (incoming && draftBytes(incoming) > maxDraftBytes) throw new Error('草稿超过 64 MiB 备份上限')
	return navigator.locks.request(retentionLock, async () => {
		const { held } = await navigator.locks.query()
		const active = new Set(held?.map(lock => lock.name))
		const removed: string[] = []
		const available = await change(async store => {
			const all: DraftSummary[] = await result(store.transaction.objectStore('summaries').getAll())
			const rows = all.filter(row => row.id !== incoming?.id)
			let bytes = rows.reduce((sum, row) => sum + row.bytes, incoming ? draftBytes(incoming) : 0)
			let count = rows.length + Number(!!incoming)
			const cutoff = Date.now() - maxAge
			const inactive = rows.filter(row => !active.has(lockPrefix + row.id)).sort((a, b) => b.time - a.time)
			for (let oldest = inactive.at(-1); oldest; oldest = inactive.at(-1)) {
				if (oldest.time >= cutoff && count <= maxDrafts && bytes <= maxDraftBytes) break
				inactive.pop()
				removed.push(oldest.id)
				bytes -= oldest.bytes
				count--
			}
			if (incoming && (count > maxDrafts || bytes > maxDraftBytes)) throw new Error('正在编辑的草稿已占满备份空间')
			for (const id of removed) erase(store, id)
			if (incoming) writeDraft(store, incoming)
			return inactive
		})
		notifyRemoved(removed)
		return available
	})
}

function erase(store: IDBObjectStore, id: string) {
	store.delete(id)
	store.transaction.objectStore('summaries').delete(id)
}

function writeDraft(store: IDBObjectStore, draft: MarkdownDraft) {
	store.put(draft)
	store.transaction.objectStore('summaries').put(draftSummary(draft))
}

export async function loadDraft(item: DraftSummary): Promise<MarkdownDraft> {
	const store = (await open()).transaction('drafts').objectStore('drafts')
	const draft: MarkdownDraft | undefined = await result(store.get(item.id))
	if (!draft || draft.time !== item.time) throw new Error('草稿已被处理，请刷新书架')
	return draft
}

// Release the working copy as an independent recovery point before reusing the tab.
export function parkDraft(draft: MarkdownDraft) {
	return change(store => {
		writeDraft(store, { ...draft, id: documentId() })
		erase(store, draft.id)
	})
}

export const putDraft = (draft: MarkdownDraft) => retainDrafts(draft)
export const removeDraft = (id: string) => change(store => erase(store, id))

// Recheck ownership and consume this exact version. Two recovery panels can show the same orphan.
export function consumeDraft(draft: DraftSummary | MarkdownDraft, copy?: MarkdownDraft) {
	return navigator.locks.request(lockPrefix + draft.id, { ifAvailable: true }, async lock => {
		if (!lock) throw new Error('该草稿正在其他标签页编辑')
		await navigator.locks.request(retentionLock, () => change(async store => {
			const previous: MarkdownDraft | undefined = await result(store.get(draft.id))
			if (previous?.time !== draft.time) throw new Error('该草稿已被处理，请刷新页面')
			if (copy) writeDraft(store, copy)
			erase(store, draft.id)
		}))
		notifyRemoved([draft.id])
	})
}

export function draftLocation(draft: MarkdownDraft): DocumentLocation {
	if (!draft.original && !draft.path) return { selected: null, current: null }
	const original = draft.original ?? draft.content
	const entry: LocalFile = draft.file
		? { kind: 'file', name: draft.name, handle: draft.file, getFile: () => draft.file!.getFile() }
		: { kind: 'file', name: draft.name, reselect: 'file', getFile: async () => new File([original], draft.name) }
	const path = draft.path ?? draft.name
	const workspace = { source: draft.directory ? fromHandle(draft.directory) : entry, path }
	return { selected: { entry, path, workspace }, current: workspace }
}
