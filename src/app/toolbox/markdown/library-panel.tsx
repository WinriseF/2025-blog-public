'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { toast } from 'sonner'
import type { DocumentSelection, useLocalDocument } from '@/hooks/use-local-document'
import { downloadBlob } from '@/lib/download-blob'
import { listBooks, matchesBook, resolveBook, shelfDocuments, type Book } from '@/lib/markdown-library'
import { consumeDraft, draftSummary, listDrafts, loadDraft, watchRemovedDrafts, type DraftSummary, type MarkdownDraft } from '@/lib/markdown-drafts'
import { fromFiles, pickSource, supportsPicker } from '@/lib/local-files/source'
import type { ShelfState } from '@/hooks/use-markdown-shelf'
import { Bookshelf } from './bookshelf'
import { ShelfActions } from './shelf-actions'

export type BookTarget = { book: Book; start: boolean }
type Props = {
	local: ReturnType<typeof useLocalDocument>
	state: ShelfState
	onNew: () => void
	currentDraft?: { record: MarkdownDraft; open: () => void; discard: () => Promise<void> }
	onOpen: (selection: DocumentSelection, target: BookTarget, signal: AbortSignal) => Promise<void>
	restoreDraft: (item: DraftSummary, book?: Book) => Promise<void>
}

export function LibraryPanel({ local, state, onOpen, onNew, restoreDraft, currentDraft }: Props) {
	const { access } = local
	const { books, showBooks } = state
	const [available, setAvailable] = useState<DraftSummary[]>([])
	const record = currentDraft?.record
	const drafts = useMemo(() => (record ? [draftSummary(record), ...available] : available), [record, available])
	const documents = useMemo(() => books && shelfDocuments(books, drafts), [books, drafts])
	const [missing, setMissing] = useState<Book | null>(null)
	const fallback = useRef<HTMLInputElement>(null)
	const refreshBooks = async () => {
		const items = await listBooks()
		const matches = (item: Book | DraftSummary) => matchesBook(item, state.query)
		if (state.query && !items.some(matches) && !drafts.some(matches)) state.resetSearch()
		showBooks(items)
		setMissing(previous => items.find(book => book.id === previous?.id) ?? null)
	}
	useEffect(() => {
		let mounted = true
		const failed = () => {
			if (mounted) toast.warning('浏览器无法访问部分草稿，请及时下载或保存修改。', { id: 'markdown-drafts-unavailable' })
		}
		const unwatch = watchRemovedDrafts(ids => setAvailable(drafts => drafts.filter(d => !ids.includes(d.id))))
		void Promise.all([
			listBooks(),
			listDrafts(failed).catch(() => {
				failed()
				return []
			})
		]).then(([items, drafts]) => {
			if (!mounted) return
			showBooks(items)
			setAvailable(drafts)
		})
		return () => {
			mounted = false
			unwatch()
		}
	}, [])
	function editDraft(draft: DraftSummary) {
		if (draft.id === currentDraft?.record.id) return currentDraft.open()
		const book = books?.find(item => item.id === draft.bookId)
		void restoreDraft(draft, book)
	}
	const downloadDraft = (draft: DraftSummary, title: string) =>
		access.run(async () => {
			const source = draft.id === record?.id ? record : await loadDraft(draft)
			downloadBlob(source.content, title)
		})
	const discardDraft = (draft: DraftSummary, title: string) =>
		access.run(async () => {
			if (!window.confirm(`丢弃“${title}”的草稿？此操作无法撤销。`)) return
			if (draft.id === currentDraft?.record.id) return currentDraft.discard()
			await consumeDraft(draft)
			setAvailable(items => items.filter(item => item.id !== draft.id))
		})
	const pendingLink = useRef<BookTarget | null>(null)
	function linkFile(target: BookTarget, file?: File) {
		void access.run(async signal => {
			const entry = file ? await fromFiles([file]) : await pickSource('toolbox-markdown', 'file', 'file')
			if (entry.kind !== 'file') return
			const { book } = target
			if (entry.name !== book.name && !window.confirm(`将“${book.alias ?? book.name}”重新关联到“${entry.name}”？`)) return
			await onOpen({ entry, path: entry.name, workspace: { source: entry } }, target, signal)
			state.forgetSnapshot(book.id)
		})
	}
	function relink(book: Book, start = false) {
		if (supportsPicker('file')) return linkFile({ book, start })
		pendingLink.current = { book, start }
		fallback.current?.click()
	}
	function openBook(book: Book, start: boolean) {
		const snapshot = state.snapshotFor(book.id)
		if (!snapshot && !book.file && !book.directory) return relink(book, start)
		void access.run(async signal => {
			try {
				await onOpen(snapshot ?? (await resolveBook(book)), { book, start }, signal)
			} catch (error) {
				if (!signal.aborted) setMissing(book)
				throw error
			}
		})
	}

	const missingFile = missing && (
		<aside className='border-border bg-article mb-4 flex flex-wrap items-center gap-3 rounded-xl border p-3 text-sm'>
			<span className='min-w-0 break-all'>无法读取 {missing.alias ?? missing.name}，请重新选择文件。</span>
			<button className='text-brand' onClick={() => relink(missing)}>
				重新关联文件
			</button>
			<button aria-label='关闭提示' onClick={() => setMissing(null)}>
				<X size={16} />
			</button>
		</aside>
	)

	return (
		<div {...access.dropHandlers}>
			<input
				type='file'
				ref={fallback}
				hidden
				aria-label='重新关联文档'
				onChange={event => {
					const file = event.currentTarget.files?.[0]
					event.currentTarget.value = ''
					const pending = pendingLink.current
					pendingLink.current = null
					if (file && pending) linkFile(pending, file)
				}}
			/>
			<Bookshelf
				busy={access.busy}
				state={state}
				documents={documents}
				edit={editDraft}
				download={downloadDraft}
				discard={discardDraft}
				actions={<ShelfActions local={local} onNew={onNew} />}
				missingFile={missingFile}
				open={openBook}
				relink={relink}
				refresh={refreshBooks}
			/>
		</div>
	)
}
