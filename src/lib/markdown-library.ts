import type { DraftSummary } from './markdown-drafts'
import type { DocumentSelection } from '@/hooks/use-local-document'
import { fileAt, fromHandle, LOCAL_PAGE_SIZE, mapLimited, permission, walkFiles, yieldToPage, type LocalDirectory, type LocalFile } from './local-files/source'
import { documentId } from './markdown-id'

export type ReadingPoint = { position: number; offset: number; progress: number }
export type Book = ReadingPoint & {
	id: string
	name: string
	alias?: string
	path: string
	folder?: string
	folderImport?: boolean
	file?: FileSystemFileHandle
	directory?: FileSystemDirectoryHandle
	size: number
	modified: number
	opened: number
	pinned: boolean
}

export const beginning: ReadingPoint = { position: 0, progress: 0, offset: 0 }
const recentLimit = 100
const markdownFormats = ['md', 'markdown', 'mdown', 'mdx']
const documentFormats = [...markdownFormats, 'txt']
const extensionPattern = (formats: string[]) => new RegExp(`\\.(${formats.join('|')})$`, 'i')
export const markdownExtension = extensionPattern(markdownFormats)
const documentExtension = extensionPattern(documentFormats)
export const documentAccept = [...documentFormats.map(format => '.' + format), 'text/markdown', 'text/plain'].join(',')

export function matchesBook(book: { name: string; path?: string; alias?: string; folder?: string }, query: string) {
	return !query || [book.alias, book.name, book.path, book.folder].some(part => part?.toLowerCase().includes(query))
}

export type ShelfDocument = { book: Book; draft?: undefined } | { book?: Book; draft: DraftSummary }

// Pair only the newest revision with its original. Older copies and drafts
// whose file left the library remain independently accessible.
export function shelfDocuments(books: Book[], drafts: DraftSummary[]): ShelfDocument[] {
	if (!drafts.length) return books.map(book => ({ book }))
	const remaining = new Map(books.map(book => [book.id, book]))
	const documents: ShelfDocument[] = []
	for (const draft of [...drafts].sort((a, b) => b.time - a.time)) {
		const book = draft.bookId ? remaining.get(draft.bookId) : undefined
		if (book) remaining.delete(book.id)
		documents.push({ book, draft })
	}
	for (const book of remaining.values()) documents.push({ book })
	const recent = ({ book, draft }: ShelfDocument) => Math.max(book?.opened ?? 0, draft?.time ?? 0)
	return documents.sort((a, b) => recent(b) - recent(a))
}

export function searchShelf(documents: ShelfDocument[], query: string) {
	if (!query) return documents
	return documents.filter(({ book, draft }) => (book && matchesBook(book, query)) || (draft && matchesBook(draft, query)))
}

export function splitDocumentName(name: string) {
	const extension = name.match(documentExtension)?.[0] ?? ''
	return { stem: name.slice(0, name.length - extension.length), extension }
}

// Pinned books and explicit folder imports are independent of the recent-file limit.
function countsAsRecent(book?: Book) {
	return !book?.pinned && !book?.folderImport
}

export function orderedBooks(books: Book[]) {
	const sorted = [...books].sort((a, b) => b.opened - a.opened)
	let recent = 0
	const kept = sorted.filter(book => !countsAsRecent(book) || recent++ < recentLimit)
	return [...kept.filter(book => book.pinned), ...kept.filter(book => !book.pinned)]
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

export function bookForFile(selection: DocumentSelection, file: File, old?: Book, point = beginning): Book {
	return {
		...sourceInfo(selection),
		...point,
		id: old?.id ?? documentId(),
		pinned: old?.pinned ?? false,
		alias: old?.alias,
		folderImport: old?.folderImport,
		size: file.size,
		modified: file.lastModified,
		opened: Date.now()
	}
}

export async function findBook(books: Book[], selection: DocumentSelection, file: File, signal?: AbortSignal) {
	const source = sourceInfo(selection)
	for (const book of books) {
		if (book.name !== source.name) continue
		if (book.file && source.file) {
			signal?.throwIfAborted()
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

export async function importBooks(source: LocalFile[] | LocalDirectory, signal: AbortSignal) {
	const folder = !Array.isArray(source)
	const candidates = new Map<string, Book[]>()
	const byPath = new Map<string, Book>()
	for (const book of await listBooks()) {
		const matches = candidates.get(book.name)
		if (matches) matches.push(book)
		else candidates.set(book.name, [book])
		if (folder && book.folder === source.name) byPath.set(book.path, book)
	}
	const snapshots = new Map<string, DocumentSelection>()
	const patches = new Map<string, Patch>()
	let skipped = 0
	let recent = 0

	async function read(selection: DocumentSelection) {
		signal.throwIfAborted()
		const { entry, path } = selection
		if (!folder && !documentExtension.test(entry.name)) return null
		const file = await entry.getFile().catch(() => null)
		signal.throwIfAborted()
		if (!file) return null

		// A matching path is only a hint: distinct folders can have the same name.
		const matches = candidates.get(entry.name) ?? []
		const preferred = matches.length > 1 ? byPath.get(path) : undefined
		const exact = preferred && (await findBook([preferred], selection, file, signal))
		const old = exact ?? (await findBook(matches, selection, file, signal))
		return { selection, file, old }
	}

	function collect(result: Awaited<ReturnType<typeof read>>) {
		if (!result) {
			skipped++
			return
		}
		const { selection, file, old } = result
		const { entry } = selection
		if (old && patches.has(old.id)) return
		if (!folder && countsAsRecent(old) && recent++ >= recentLimit) {
			skipped++
			return
		}
		const book = old ?? bookForFile(selection, file)
		if (!folder && !old) candidates.set(entry.name, [...(candidates.get(entry.name) ?? []), book])
		if (!entry.handle) snapshots.set(book.id, selection)
		// Keep the file version associated with the saved reading position until the next read.
		const patch = old ? { opened: Date.now() } : book
		patches.set(book.id, folder ? { ...patch, ...sourceInfo(selection), folderImport: true } : patch)
	}

	if (folder) {
		const workspace = { source }
		const batch: DocumentSelection[] = []
		async function flush() {
			const results = await mapLimited(batch, read)
			signal.throwIfAborted()
			// Commit in traversal order, regardless of which read finished first.
			results.forEach(collect)
			batch.length = 0
		}
		for await (const { path, file } of walkFiles(source, signal)) {
			if (!markdownExtension.test(file.name)) continue
			batch.push({ entry: file, path, workspace })
			if (batch.length === LOCAL_PAGE_SIZE) {
				await flush()
				await yieldToPage()
			}
		}
		if (batch.length) await flush()
	} else {
		// Multiple selections can repeat a file, so each lookup needs the prior result.
		for (const entry of source) collect(await read({ entry, path: entry.name, workspace: { source: entry } }))
	}
	signal.throwIfAborted()
	if (!patches.size) throw new Error(folder ? '文件夹及其子文件夹中没有可读取的 Markdown 文件' : '没有可读取的 Markdown 或文本文件')
	const { books } = await changeBooks(patches)
	return { books, snapshots, count: patches.size, skipped }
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

export async function changeBook(id: string, patch: Patch) {
	const { saved } = await changeBooks(new Map([[id, patch]]))
	return saved
}

// Partial updates must never recreate a book that another tab removed.
function mergeBook(old: Book | undefined, patch: Patch) {
	if (!patch || (!old && !patch.id)) return null
	return { ...old, ...patch } as Book
}

async function persistChanges(patches: Map<string, Patch>) {
	const records = await store('readwrite')
	const tx = records.transaction
	const done = new Promise<boolean>(resolve => {
		tx.oncomplete = () => resolve(true)
		tx.onabort = () => resolve(false)
	})
	const changes = [...patches]
	const writes = changes.map(async ([id, patch]) => {
		const old = await request<Book | undefined>(records.get(id))
		const next = mergeBook(old, patch)
		if (next) records.put(next)
		else if (patch === null) records.delete(id)
		else return false
		return true
	})
	const applied = await Promise.all(writes)
	let books: Book[] | undefined
	// Only changes to the shelf order need a full read and eviction pass.
	if (changes.some(([, patch]) => patch?.opened !== undefined || patch?.pinned !== undefined)) {
		const rows = await request<Book[]>(records.getAll())
		books = orderedBooks(rows)
		const keep = new Set(books.map(book => book.id))
		for (const row of rows) if (!keep.has(row.id)) records.delete(row.id)
	}
	if (!(await done)) throw tx.error
	return { books, saved: applied.every(Boolean) }
}

function updateMemory(patches: Map<string, Patch>) {
	const items = new Map(memory.map(book => [book.id, book]))
	for (const [id, patch] of patches) {
		const next = mergeBook(items.get(id), patch)
		if (next) items.set(id, next)
		else items.delete(id)
	}
	return orderedBooks([...items.values()])
}

async function changeBooks(patches: Map<string, Patch>) {
	if (!volatile) {
		try {
			const { books, saved } = await persistChanges(patches)
			memory = books ?? updateMemory(patches)
			return { books: memory, saved }
		} catch {
			volatile = true
		}
	}
	memory = updateMemory(patches)
	return { books: memory, saved: false }
}
