import { describe, expect, it, vi } from 'vitest'
import {
	beginning,
	findBook,
	matchesBook,
	searchShelf,
	shelfDocuments,
	splitDocumentName,
	orderedBooks,
	resumePoint,
	sourceInfo,
	type Book
} from '@/lib/markdown-library'
import { fromFiles, LOCAL_PAGE_SIZE, type LocalDirectory } from '@/lib/local-files/source'
import type { DocumentSelection } from '@/hooks/use-local-document'

function book(id: string, opened = 1): Book {
	return {
		id,
		opened,
		name: 'README.md',
		path: 'docs/README.md',
		folder: 'work',
		size: 100,
		modified: 10,
		position: 40,
		offset: -8,
		progress: 0.4,
		pinned: false
	}
}

function selection(handle?: FileSystemFileHandle): DocumentSelection {
	return {
		path: 'docs/README.md',
		workspace: { source: { name: 'work', kind: 'directory', async *entries() {} } },
		entry: { name: 'README.md', kind: 'file', handle, getFile: vi.fn() }
	}
}

function folderWithFiles(count: number, read: (index: number) => Promise<File>): LocalDirectory {
	return {
		kind: 'directory',
		name: 'docs',
		async *entries() {
			for (let i = 0; i < count; i++) yield { kind: 'file', name: i + '.md', getFile: () => read(i) }
		}
	}
}

// Each import scenario owns its in-memory shelf when IndexedDB is unavailable.
function freshLibrary() {
	vi.resetModules()
	return import('@/lib/markdown-library')
}

describe('Markdown bookshelf', () => {
	it('keeps the latest draft on its own book and preserves older and unlinked drafts', () => {
		const saved = { ...book('saved', 2), pinned: true, alias: '自定义.md' }
		const other = book('same-name', 4)
		const old = { id: 'old', bookId: saved.id, time: 1, name: saved.name, size: 8, bytes: 8 }
		const latest = { ...old, id: 'new', time: 5 }
		const detached = { ...old, id: 'detached', bookId: 'missing', time: 3, path: 'archive/README.md' }
		const documents = shelfDocuments([saved, other], [old, latest, detached])
		expect(documents).toEqual([{ book: saved, draft: latest }, { book: other }, { draft: detached }, { draft: old }])
		expect(searchShelf(documents, '自定义')).toEqual([{ book: saved, draft: latest }])
		expect(searchShelf(documents, 'archive')).toEqual([{ draft: detached }])
		expect(shelfDocuments([saved], [old])).toEqual([{ book: saved, draft: old }])
	})
	it('imports individual files without reading bodies and preserves existing reading state', async () => {
		const { changeBook, importBooks, listBooks } = await freshLibrary()
		const signal = new AbortController().signal
		const file = new File(['# A'], 'a.md')
		const first = { kind: 'file' as const, name: file.name, getFile: async () => file }
		const broken = {
			...first,
			name: 'broken.md',
			getFile: async () => {
				throw new Error('missing')
			}
		}
		const ignored = { ...first, name: 'image.png', getFile: vi.fn() }
		const read = vi.spyOn(file, 'arrayBuffer')
		const result = await importBooks([first, first, broken, ignored], signal)
		expect(result.skipped).toBe(2)
		expect(result.count).toBe(1)
		expect(result.snapshots.get(result.books[0].id)?.entry).toBe(first)
		expect(ignored.getFile).not.toHaveBeenCalled()
		const [item] = await listBooks()
		expect(item).toMatchObject({ name: file.name, path: file.name, ...beginning })
		expect(item.folder).toBeUndefined()
		const patch = { alias: '自定义.md', pinned: true, progress: 0.5, position: 1 }
		await changeBook(item.id, patch)
		await importBooks([first, { ...first, name: 'b.md', getFile: async () => new File(['# B'], 'b.md') }], signal)
		const books = await listBooks()
		expect(books).toHaveLength(2)
		expect(books[0]).toMatchObject({ id: item.id, ...patch })
		expect(read).not.toHaveBeenCalled()
	})
	it('still links a pinned file selected after 100 ordinary files', async () => {
		const { importBooks, changeBook } = await freshLibrary()
		const signal = new AbortController().signal
		const entry = (name: string) => {
			const file = new File(['# A'], name)
			return { kind: 'file' as const, name, getFile: async () => file }
		}
		const pinned = entry('pinned.md')
		const {
			books: [original]
		} = await importBooks([pinned], signal)
		await changeBook(original.id, { pinned: true })
		const files = Array.from({ length: 101 }, (_, i) => entry(i + '.md'))
		const result = await importBooks([...files, pinned], signal)
		expect(result.skipped).toBe(1)
		expect(result.books).toHaveLength(101)
		expect(result.snapshots.get(original.id)?.entry).toBe(pinned)
	})
	it('imports nested Markdown, keeps same-name paths distinct and does not trim large folders', async () => {
		const { importBooks } = await freshLibrary()
		const paths = [
			'one/a.md',
			'two/a.md',
			'two/deep/笔记.MARKDOWN',
			'three/demo.mdx',
			'notes.txt',
			'img.jpg',
			...Array.from({ length: 101 }, (_, i) => i + '.md')
		]
		const files = paths.map(path => {
			const file = new File(['# title'], path.split('/').at(-1)!)
			Object.defineProperty(file, 'webkitRelativePath', { value: 'root/' + path })
			return file
		})
		const dir = await fromFiles(files)
		if (dir.kind !== 'directory') throw new Error('Expected directory')
		const signal = new AbortController().signal
		const first = await importBooks(dir, signal)
		expect(first.count).toBe(105)
		const second = await importBooks(dir, signal)
		const items = second.books.filter(item => item.folder === 'root')
		expect(items).toHaveLength(105)
		expect(
			items
				.filter(item => item.name === 'a.md')
				.map(item => item.path)
				.sort()
		).toEqual(['one/a.md', 'two/a.md'])
		const nested = items.find(item => item.path === 'two/deep/笔记.MARKDOWN')!
		expect(second.snapshots.get(nested.id)?.workspace.source).toBe(dir)
		expect(first.snapshots.has(nested.id)).toBe(true)
	})
	it('bounds folder reads and collects out-of-order completions in traversal order', async () => {
		const { importBooks } = await freshLibrary()
		const names = Array.from({ length: LOCAL_PAGE_SIZE + 3 }, (_, i) => i + '.md')
		let active = 0
		let peak = 0
		const dir = folderWithFiles(names.length, async i => {
			peak = Math.max(peak, ++active)
			if (i === 0) await new Promise(resolve => setTimeout(resolve, 0))
			await Promise.resolve()
			active--
			if (i === 4) throw new Error('missing')
			return new File([], names[i])
		})
		const result = await importBooks(dir, new AbortController().signal)
		expect(peak).toBe(8)
		expect(result.skipped).toBe(1)
		expect([...result.snapshots.values()].map(item => item.path)).toEqual(names.filter(name => name !== '4.md'))
	})
	it('discards completed batches if the import is cancelled during a later read', async () => {
		const { importBooks, listBooks } = await freshLibrary()
		const controller = new AbortController()
		const dir = folderWithFiles(LOCAL_PAGE_SIZE + 1, async i => {
			if (i === LOCAL_PAGE_SIZE) controller.abort()
			return new File([], i + '.md')
		})
		await expect(importBooks(dir, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
		expect(await listBooks()).toEqual([])
	})
	it('checks the matching relative path first and still verifies file identity', async () => {
		const { importBooks } = await freshLibrary()
		const isSameEntry = vi.fn(async function (this: FileSystemFileHandle, handle: FileSystemFileHandle) {
			return this === handle
		})
		const handles = Array.from({ length: 12 }, () => ({ isSameEntry }) as unknown as FileSystemFileHandle)
		const dir: LocalDirectory = {
			kind: 'directory',
			name: 'docs',
			async *entries() {
				for (const [i, handle] of handles.entries()) {
					yield {
						name: String(i),
						kind: 'directory',
						async *entries() {
							yield { kind: 'file', name: 'README.md', handle, getFile: async () => new File([], 'README.md') }
						}
					}
				}
			}
		}
		const { signal } = new AbortController()
		await importBooks(dir, signal)
		expect((await importBooks(dir, signal)).books).toHaveLength(handles.length)
		expect(isSameEntry).toHaveBeenCalledTimes(handles.length)
		handles[0] = { isSameEntry } as unknown as FileSystemFileHandle
		expect((await importBooks(dir, signal)).books).toHaveLength(handles.length + 1)
	})
	it('keeps the original suffix and dotted titles when shortening file names', () => {
		expect(splitDocumentName('release.1.MD')).toEqual({ stem: 'release.1', extension: '.MD' })
		expect(splitDocumentName('会议记录.txt')).toEqual({ stem: '会议记录', extension: '.txt' })
		expect(splitDocumentName('版本1.0')).toEqual({ stem: '版本1.0', extension: '' })
	})
	it('finds an aliased book by its title, original name, folder and path', () => {
		const item = { ...book('a'), alias: '阅读笔记.md' }
		for (const query of ['笔记', 'readme', 'work', 'docs/readme', '']) expect(matchesBook(item, query)).toBe(true)
		expect(matchesBook(item, 'missing')).toBe(false)
	})
	it('only evicts ordinary records, keeping both groups in reading order', () => {
		const books = Array.from({ length: 105 }, (_, i) => book(String(i), i))
		books[0].pinned = books[2].pinned = true
		const visible = orderedBooks(books)
		expect(visible).toHaveLength(102)
		expect(visible.slice(0, 3).map(row => row.id)).toEqual(['2', '0', '104'])
		expect(visible.at(-1)?.id).toBe('5')
	})
	it('uses source positions for unchanged files, approximate progress for edits, and resets for unrelated sizes', () => {
		const old = book('a')
		expect(resumePoint(old, { size: 100, lastModified: 10 }, 100)).toEqual({ position: 40, offset: -8, progress: 0.4 })
		expect(resumePoint(old, { size: 120, lastModified: 20 }, 120)).toEqual({ position: 48, offset: 0, progress: 0.4 })
		expect(resumePoint(old, { size: 1, lastModified: 20 }, 1)).toEqual(beginning)
	})
	it('distinguishes identical names by file identity without reading bodies', async () => {
		const current = { isSameEntry: vi.fn(async handle => handle === second) } as unknown as FileSystemFileHandle
		const second = {} as FileSystemFileHandle
		const items = [
			{ ...book('a'), file: {} as FileSystemFileHandle },
			{ ...book('b'), file: second }
		]
		const input = selection(current)
		expect((await findBook(items, input, new File([], 'README.md')))?.id).toBe('b')
		expect(input.entry.getFile).not.toHaveBeenCalled()
		expect(sourceInfo(input)).not.toHaveProperty('content')
	})
	it('does not conflate fallback files from distinct folders or changed snapshots', async () => {
		const file = new File(['x'.repeat(100)], 'README.md', { lastModified: 10 })
		const items = [{ ...book('a'), folder: 'home' }, { ...book('b'), modified: 30 }, book('c')]
		expect((await findBook(items, selection(), file))?.id).toBe('c')
	})
})
