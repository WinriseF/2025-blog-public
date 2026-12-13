'use client'

import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { DocumentSelection, useLocalDocument } from '@/hooks/use-local-document'
import { downloadBlob } from '@/lib/download-blob'
import { listBooks, matchesBook, resolveBook, type Book } from '@/lib/markdown-library'
import { listDrafts, watchRemovedDrafts, consumeDraft, loadDraft, type DraftSummary } from '@/lib/markdown-drafts'
import { fromFiles, pickSource, supportsPicker } from '@/lib/local-files/source'
import type { ShelfState } from '@/hooks/use-markdown-shelf'
import { Bookshelf } from './bookshelf'
import { ShelfActions } from './shelf-actions'

export type BookTarget = { book: Book; start: boolean }
type Props = {
	local: ReturnType<typeof useLocalDocument>
	state: ShelfState
	onNew: () => void
	resume?: () => void
	onOpen: (selection: DocumentSelection, target: BookTarget, signal: AbortSignal) => Promise<void>
	restoreDraft: (item: DraftSummary, book?: Book) => Promise<void>
}

export function LibraryPanel({ local, state, onOpen, onNew, restoreDraft, resume }: Props) {
	const { access } = local
	const { books, showBooks } = state
	const [available, setAvailable] = useState<DraftSummary[]>([])
	const [draftFailed, setDraftFailed] = useState(false)
	const [missing, setMissing] = useState<Book | null>(null)
	const fallback = useRef<HTMLInputElement>(null)
	const refreshBooks = async () => {
		const items = await listBooks()
		if (!items.some(book => matchesBook(book, state.query))) state.resetSearch()
		showBooks(items)
		setMissing(previous => items.find(book => book.id === previous?.id) ?? null)
	}
	useEffect(() => {
		let mounted = true
		const failed = () => {
			if (mounted) setDraftFailed(true)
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
	const discardDraft = (draft: DraftSummary, title: string) =>
		access.run(async () => {
			if (!window.confirm(`丢弃“${title}”的草稿？此操作无法撤销。`)) return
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
		const offer = available.find(d => d.bookId === book.id)
		if (offer && !start && window.confirm('这篇文档有未保存的修改。确定恢复最新草稿？取消将打开原文件并保留草稿。')) return void restoreDraft(offer, book)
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

	const recovery = (
		<>
			{resume && (
				<aside className='border-border bg-article mb-3 rounded-xl border p-4'>
					当前标签页有未保存的修改{' '}
					<button className='text-brand ml-3' onClick={resume}>
						继续编辑
					</button>
				</aside>
			)}
			{draftFailed && (
				<p role='alert' className='mb-4 text-sm'>
					浏览器无法访问部分草稿，请及时下载或保存修改。
				</p>
			)}
			{missing && (
				<aside className='border-border bg-article mb-4 flex flex-wrap items-center gap-3 rounded-xl border p-3 text-sm'>
					<span className='min-w-0 break-all'>无法读取 {missing.alias ?? missing.name}，请重新选择文件。</span>
					<button className='text-brand' onClick={() => relink(missing)}>
						重新关联文件
					</button>
					<button aria-label='关闭提示' onClick={() => setMissing(null)}>
						<X size={16} />
					</button>
				</aside>
			)}
			{available.map(draft => {
				const book = books?.find(item => item.id === draft.bookId)
				const title = book?.alias ?? draft.path ?? draft.name
				return (
					<aside
						key={draft.id}
						aria-label='可恢复草稿'
						className='bg-article border-border mb-3 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm'>
						<div className='min-w-0 flex-1 basis-52'>
							<strong className='block truncate'>{title}</strong>
							<span className='text-secondary text-xs'>
								未保存草稿 · {new Date(draft.time).toLocaleString('zh-CN')} · {Math.ceil(draft.size / 1024)} KB
							</span>
						</div>
						<button className='text-brand min-h-9' disabled={access.busy} onClick={() => void restoreDraft(draft, book)}>
							恢复
						</button>
						<button className='min-h-9' onClick={() => void access.run(async () => downloadBlob((await loadDraft(draft)).content, book?.alias ?? draft.name))}>
							下载
						</button>
						<button className='text-secondary min-h-9' disabled={access.busy} onClick={() => void discardDraft(draft, title)}>
							丢弃
						</button>
					</aside>
				)
			})}
		</>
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
				drafts={available}
				actions={<ShelfActions local={local} onNew={onNew} />}
				recovery={recovery}
				open={openBook}
				relink={relink}
				refresh={refreshBooks}
			/>
		</div>
	)
}
