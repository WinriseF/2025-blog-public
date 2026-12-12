import type { DocumentSelection } from '@/hooks/use-local-document'
import { fileAt, fromHandle, permission } from './local-files/source'

export type ReadingPoint = { position: number; offset: number; progress: number }
export type Book = ReadingPoint & {
	id: string
	name: string
	alias?: string
	path: string
	folder?: string
	file?: FileSystemFileHandle
	directory?: FileSystemDirectoryHandle
	size: number
	modified: number
	opened: number
	pinned: boolean
}

export const beginning: ReadingPoint = { position: 0, progress: 0, offset: 0 }

export function matchesBook(book: Book, query: string) {
	return !query || [book.alias, book.name, book.path, book.folder].some(part => part?.toLowerCase().includes(query))
}

export function splitDocumentName(name: string) {
	const extension = name.match(/\.(md|markdown|mdown|mdx|txt)$/i)?.[0] ?? ''
	return { stem: name.slice(0, name.length - extension.length), extension }
}

export function orderedBooks(books: Book[]) {
	const sorted = [...books].sort((a, b) => b.opened - a.opened)
	return [...sorted.filter(book => book.pinned), ...sorted.filter(book => !book.pinned).slice(0, 100)]
}

export function resumePoint(book: Book, file: Pick<File, 'size' | 'lastModified'>, length: number): ReadingPoint {
	if (book.size === file.size && book.modified === file.lastModified) {
		return { position: Math.min(length, book.position), offset: book.offset, progress: book.progress }
	}
	if (!book.size || !file.size || file.size > book.size * 4 || book.size > file.size * 4) return beginning
	return { position: Math.round(book.progress * length), offset: 0, progress: book.progress }
}

export function sourceInfo({ entry, workspace, path }: DocumentSelection) {
	const parent = workspace.source.kind === 'directory' ? workspace.source : undefined
	return { name: entry.name, path, folder: parent?.name, file: entry.handle, directory: parent?.handle }
}

export async function findBook(books: Book[], selection: DocumentSelection, file: File) {
	const source = sourceInfo(selection)
	for (const book of books) {
		if (book.name !== source.name) continue
		if (book.file && source.file) {
			if (await source.file.isSameEntry(book.file).catch(() => false)) return book
		} else if (
			!book.file &&
			!source.file &&
			source.path === book.path &&
			source.folder === book.folder &&
			book.size === file.size &&
			book.modified === file.lastModified
		)
			return book
	}
}

export async function resolveBook(book: Book): Promise<DocumentSelection> {
	const handle = book.directory ?? book.file
	if (!handle) throw new Error('请选择原文件重新关联')
	if ((await permission(handle, 'read', true)) !== 'granted') throw new Error('未获得读取权限，请重新关联文件')
	const source = fromHandle(handle)
	const entry = source.kind === 'file' ? source : await fileAt(source, book.path)
	return { entry, workspace: { source }, path: book.path }
}

// Only handles and reading metadata live here. No Markdown, rendered HTML or File snapshots.
let database: Promise<IDBDatabase> | undefined
let memory: Book[] = []
let volatile = false
export const memoryOnly = () => volatile

function request<T>(req: IDBRequest<T>) {
	return new Promise<T>((resolve, reject) => {
		req.onsuccess = () => resolve(req.result)
		req.onerror = () => reject(req.error)
	})
}

async function store(mode: IDBTransactionMode) {
	if (!database) {
		const db = indexedDB.open('markdown-library', 1)
		db.onupgradeneeded = () => db.result.createObjectStore('books', { keyPath: 'id' })
		database = request(db)
	}
	return (await database).transaction('books', mode).objectStore('books')
}

export async function listBooks() {
	if (!volatile) {
		try {
			memory = orderedBooks(await request<Book[]>((await store('readonly')).getAll()))
		} catch {
			volatile = true
		}
	}
	return memory
}

type Patch = Partial<Book> | null
// Merge patches inside one transaction so progress cannot undo a pin or resurrect a removed book.
export async function changeBook(id: string, patch: Patch) {
	const merge = (old?: Book) => (patch && (old || patch.id) ? ({ ...old, ...patch } as Book) : null)
	let saved = false
	const updateMemory = () => {
		const next = merge(memory.find(item => item.id === id))
		memory = orderedBooks([...memory.filter(item => item.id !== id), ...(next ? [next] : [])])
	}
	if (!volatile) {
		try {
			const books = await store('readwrite')
			const tx = books.transaction
			const done = new Promise<boolean>(resolve => {
				tx.oncomplete = () => resolve(true)
				tx.onabort = () => resolve(false)
			})
			const old = await request<Book | undefined>(books.get(id))
			const next = merge(old)
			if (!next) books.delete(id)
			else {
				books.put(next)
				if (patch?.opened !== undefined || patch?.pinned !== undefined) {
					const rows = await request<Book[]>(books.getAll())
					const keep = new Set(orderedBooks(rows).map(row => row.id))
					for (const row of rows) if (!keep.has(row.id)) books.delete(row.id)
				}
			}
			if (!(await done)) volatile = true
			else saved = !!next || patch === null
		} catch {
			volatile = true
		}
	}
	updateMemory()
	return saved
}
