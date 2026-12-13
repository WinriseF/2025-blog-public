'use client'

import { useRef, useState } from 'react'
import { toast } from 'sonner'
import type { DocumentSelection } from './use-local-document'
import type { LocalDirectory } from '@/lib/local-files/source'
import { importBooks, type Book } from '@/lib/markdown-library'

export function useShelfState() {
	const [books, setBooks] = useState<Book[] | null>(null)
	const [search, setSearch] = useState('')
	const query = search.trim().toLowerCase()
	const scroll = useRef(0)
	// Browsers without persistent handles can still open imported files in this tab.
	const snapshots = useRef(new Map<string, DocumentSelection>())

	function resetSearch() {
		setSearch('')
		scroll.current = 0
	}

	function showBooks(items: Book[]) {
		const ids = new Set(items.map(book => book.id))
		for (const id of snapshots.current.keys()) {
			if (!ids.has(id)) snapshots.current.delete(id)
		}
		setBooks(items)
	}

	async function addFiles(source: LocalDirectory, signal: AbortSignal) {
		const result = await importBooks(source.selectedFiles ?? source, signal)
		signal.throwIfAborted()
		for (const [id, selection] of result.snapshots) snapshots.current.set(id, selection)
		resetSearch()
		showBooks(result.books)
		const message = `已加入书架 ${result.count} 篇文档`
		if (result.skipped) toast.warning(`${message}，跳过 ${result.skipped} 个文件`)
		else toast.success(message)
	}

	return {
		books,
		search,
		setSearch,
		query,
		resetSearch,
		scroll,
		addFiles,
		showBooks,
		clearBooks: () => setBooks(null),
		snapshotFor: (id: string) => snapshots.current.get(id),
		forgetSnapshot: (id: string) => snapshots.current.delete(id)
	}
}

export type ShelfState = ReturnType<typeof useShelfState>
