import { describe, expect, it, vi } from 'vitest'
import { beginning, findBook, matchesBook, splitDocumentName, orderedBooks, resumePoint, sourceInfo, type Book } from '@/lib/markdown-library'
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

describe('Markdown bookshelf', () => {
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
