'use client'

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, BookOpen, Check, Clock3, Download, FolderOpen, Library, Link2, PenLine, Pin, PinOff, RotateCcw, Search, Trash2, X } from 'lucide-react'
import { ActionMenu } from '@/components/ui/action-menu'
import { changeBook, memoryOnly, searchShelf, splitDocumentName, type Book, type ShelfDocument } from '@/lib/markdown-library'
import type { ShelfState } from '@/hooks/use-markdown-shelf'
import type { DraftSummary } from '@/lib/markdown-drafts'
import styles from './bookshelf.module.css'

type BookActions = {
	busy: boolean
	open: (book: Book, start: boolean) => void
	relink: (book: Book) => void
	refresh: () => Promise<void>
	edit: (draft: DraftSummary) => void
	download: (draft: DraftSummary, title: string) => void
	discard: (draft: DraftSummary, title: string) => void
}

type Props = BookActions & {
	state: ShelfState
	documents: ShelfDocument[] | null
	actions: ReactNode
	missingFile: ReactNode
}

function elapsed(time: number) {
	const minutes = Math.max(0, Math.floor((Date.now() - time) / 60000))
	if (!minutes) return '刚刚'
	if (minutes < 60) return minutes + ' 分钟前'
	if (minutes < 1440) return Math.floor(minutes / 60) + ' 小时前'
	if (minutes < 43200) return Math.floor(minutes / 1440) + ' 天前'
	return new Date(time).toLocaleDateString('zh-CN')
}

function size(bytes: number) {
	if (bytes < 1024) return bytes + ' B'
	return bytes < 1048576 ? +(bytes / 1024).toFixed(1) + ' KB' : +(bytes / 1048576).toFixed(1) + ' MB'
}

function OpenBook() {
	return (
		<svg
			className={styles.art}
			width='126'
			height='81'
			viewBox='0 0 224 144'
			aria-hidden='true'
			fill='none'
			stroke='currentColor'
			strokeWidth='2'
			strokeLinejoin='round'
			strokeLinecap='round'>
			<ellipse cx='112' cy='126' rx='86' ry='6' fill='currentColor' opacity='.09' stroke='none' />
			<circle cx='112' cy='72' r='64' fill='currentColor' opacity='.065' stroke='none' />
			<path d='M25 47q48-7 87 11 39-18 87-11v74q-46-7-87 3-41-10-87-3Z' fill='currentColor' fillOpacity='.2' />
			<path d='M32 39q44-4 80 14 36-18 80-14v73q-40-3-80 8-40-11-80-8Z' fill='var(--color-bg)' />
			<path d='M112 116Q84 96 40 104V30Q84 25 112 48Z' fill='var(--color-article)' />
			<g className={styles.page}>
				<path d='M112 116q28-20 72-12V30q-44-5-72 18Z' fill='var(--color-bg)' />
				<path d='M112 116q28-20 72-12V30q-44-5-72 18Z' fill='var(--color-article)' />
				<path d='M126 59q20-11 45-10m-45 22q20-11 45-10m-45 22q13-7 25-8' opacity='.55' />
				<path d='M152 30v28l7-6 7 5V29' fill='currentColor' />
			</g>
			<path d='M55 51v21m0-21 10 12 10-12v21m9-13v15m-5-5 5 5 5-5' strokeWidth='3' />
			<path d='M55 86q22-1 40 8' opacity='.5' />
			<path d='M22 16v14m-7-7h14m165-12v10m-5-5h10m9 61v8m-4-4h8' />
		</svg>
	)
}

function ReadingProgress({ progress }: { progress: number }) {
	const percent = progress === 1 ? 100 : Math.min(99, Math.round(progress * 100))
	return (
		<>
			<span className='mr-[5px] h-1 flex-1 rounded-full bg-(--line)'>
				<span className='bg-brand block h-full rounded-full' style={{ width: percent + '%' }} />
			</span>
			{percent === 100 && <Check size={12} />}
			{percent === 100 ? '已读' : percent + '%'}
		</>
	)
}

function BookItem({ item, busy, open, relink, refresh, edit, download, discard }: BookActions & { item: ShelfDocument }) {
	const row = useRef<HTMLLIElement>(null)
	const { book, draft } = item
	const source = draft ?? book
	const title = book?.alias ?? source.name
	const path = book?.path ?? source.path ?? ''
	const folder = [book?.folder, path.slice(0, Math.max(0, path.lastIndexOf('/')))].filter(Boolean).join(' / ')
	const time = draft ? draft.time : book.opened
	const opened = new Date(time)
	const { stem, extension } = splitDocumentName(title)
	const update = async (patch: { pinned: boolean } | null) => {
		if (!book) return
		if (!patch && !window.confirm('从书架移除“' + title + '”？本地文件和草稿都会保留。')) return
		if (!patch && !draft && row.current && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
			const motion = row.current.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.96)' }], { duration: 160, fill: 'forwards' })
			await motion.finished.catch(() => {})
		}
		await changeBook(book.id, patch)
		await refresh()
	}

	const menu = []
	if (book) {
		menu.push({ label: book.pinned ? '取消置顶' : '置顶', icon: book.pinned ? PinOff : Pin, onSelect: () => update({ pinned: !book.pinned }) })
		if (draft) menu.push({ label: '打开原文件', icon: BookOpen, onSelect: () => open(book, false) })
		menu.push(
			{ label: '从头阅读', icon: RotateCcw, onSelect: () => open(book, true) },
			{ label: '重新关联文件', icon: Link2, onSelect: () => relink(book) },
			{ label: '从书架移除', icon: Trash2, onSelect: () => update(null) }
		)
	}
	if (draft) {
		menu.push(
			{ label: '下载草稿', icon: Download, onSelect: () => download(draft, title) },
			{ label: '丢弃草稿', icon: Trash2, onSelect: () => discard(draft, title) }
		)
	}
	return (
		<li ref={row} className={styles.book}>
			<button
				type='button'
				className={styles.read}
				disabled={busy}
				aria-label={(draft ? '继续编辑 ' : '继续阅读 ') + title}
				onClick={() => (draft ? edit(draft) : open(book, false))}>
				<svg
					className={styles.mark}
					width='31'
					height='34'
					viewBox='0 0 32 36'
					fill='none'
					stroke='currentColor'
					strokeWidth='1.8'
					strokeLinejoin='round'
					strokeLinecap='round'
					aria-hidden='true'>
					<path d='M20 2H7a3 3 0 0 0-3 3v26a3 3 0 0 0 3 3h18a3 3 0 0 0 3-3V10Z' fill='currentColor' fillOpacity='.07' />
					<path className={styles.fold} d='M20 2v8h8' />
					<path d='M9 24v-8l4 5 4-5v8m5-7v7m-2-2 2 2 2-2' />
				</svg>
				<strong
					className='flex min-w-0 text-[14px] leading-normal font-medium whitespace-nowrap min-[641px]:text-[15px]'
					title={book?.alias ? title + ' · ' + book.name : title}>
					<span className='truncate'>{stem}</span>
					{extension}
				</strong>
				<span className='text-secondary flex min-w-0 items-center gap-1.5 text-[11px] whitespace-nowrap tabular-nums min-[641px]:text-[12px]'>
					<time dateTime={opened.toISOString()} title={opened.toLocaleString()}>
						{elapsed(time)}
					</time>
					<span aria-hidden>·</span>
					<span>{size(source.size)}</span>
					{folder && (
						<span className='ml-1 truncate border-l border-(--line) pl-2.5' title={folder}>
							{folder}
						</span>
					)}
				</span>
				<span className='flex min-w-0 items-center gap-1 text-[11px] whitespace-nowrap text-(--accent) tabular-nums min-[641px]:mt-2'>
					{book ? (
						<ReadingProgress progress={book.progress} />
					) : (
						<>
							<PenLine size={12} />
							继续编辑
						</>
					)}
				</span>
			</button>
			<div className={styles.menu}>
				{draft && (
					<span className='text-secondary flex items-center gap-1 text-xs'>
						<span className='size-1.5 rounded-full bg-[#e39948]' />
						草稿
					</span>
				)}
				<ActionMenu
					ariaLabel={'管理 ' + title}
					disabled={busy}
					className='text-secondary hover:text-primary hover:border-brand/45 focus-visible:border-brand/60 border border-transparent hover:bg-(--soft)'
					actions={menu}
				/>
			</div>
		</li>
	)
}

function ShelfToolbar({ state, count }: { state: ShelfState; count: number }) {
	const { search, setSearch } = state
	const input = useRef<HTMLInputElement>(null)
	function clear() {
		setSearch('')
		input.current?.focus()
	}
	return (
		<div className='text-secondary flex items-center justify-end border-t border-(--line) py-4 text-[13px]'>
			<span className={styles.count} role='status'>
				{state.query ? '搜索结果' : '全部文档'} · {count}
			</span>
			<div className={styles.search}>
				<label className='flex h-full min-w-0 flex-1 cursor-text items-center gap-2 pl-3'>
					<Search size={16} aria-hidden className='pointer-events-none shrink-0' />
					<input
						ref={input}
						className='text-primary h-full w-0 min-w-0 flex-1 outline-none'
						aria-label='搜索文档'
						placeholder='搜索文件名或路径'
						value={search}
						onChange={event => setSearch(event.target.value)}
						onKeyDown={event => {
							if (event.key === 'Escape' && search && !event.nativeEvent.isComposing) {
								event.preventDefault()
								clear()
							}
						}}
					/>
				</label>
				{search && (
					<button
						className='grid size-10 flex-none place-items-center rounded-[9px] hover:bg-(--soft) hover:text-(--accent)'
						aria-label='清空搜索'
						type='button'
						onMouseDown={event => event.preventDefault()}
						onClick={clear}>
						<X size={16} />
					</button>
				)}
			</div>
		</div>
	)
}

export function Bookshelf({ state, documents, actions, missingFile, ...commands }: Props) {
	const { query, scroll } = state
	const ready = documents !== null
	const hasDocuments = ready && documents.length > 0
	const [dragging, setDragging] = useState(false)
	useLayoutEffect(() => {
		if (ready) window.scrollTo({ top: scroll.current, behavior: 'instant' })
	}, [ready, scroll])
	const matches = searchShelf(documents ?? [], query)
	return (
		<main
			className={styles.shelf}
			onDragOver={e => {
				if (e.dataTransfer.types.includes('Files')) setDragging(true)
			}}
			onDragLeave={e => {
				if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragging(false)
			}}
			onDropCapture={() => setDragging(false)}>
			<Link className='text-secondary mb-3 flex w-fit items-center gap-2 text-[13px] hover:text-(--accent) min-[641px]:mb-[18px]' href='/toolbox'>
				<ArrowLeft size={15} />
				工具箱
			</Link>
			{hasDocuments && (
				<header className={styles.header}>
					<div className='flex items-center gap-3'>
						<Library className='text-(--accent)' size={26} strokeWidth={1.7} />
						<h1 className='text-[clamp(23px,2vw,29px)] font-[650] tracking-[.02em]'>我的书架</h1>
						<span className='text-secondary border-l border-(--line) pl-3 tracking-[.04em]'>Markdown</span>
					</div>
					{actions}
				</header>
			)}
			{memoryOnly() && (
				<p role='status' className='mb-3 text-xs'>
					浏览器无法持久保存书架，阅读记录仅在本次访问有效。
				</p>
			)}
			{missingFile}
			{!ready ? (
				<p className='text-secondary py-16 text-center' role='status'>
					正在打开书架…
				</p>
			) : !hasDocuments ? (
				<section className='grid min-h-[60dvh] content-center justify-items-center'>
					<OpenBook />
					<h1 className='mt-3.5 mb-6 text-[24px] font-[650] tracking-[.04em]'>我的书架</h1>
					{actions}
				</section>
			) : (
				<>
					<ShelfToolbar state={state} count={matches.length} />
					{!matches.length && <p className='text-secondary py-20 text-center'>未找到匹配的文档</p>}
					{[true, false].map(pinned => {
						const group = matches.filter(item => !!item.book?.pinned === pinned)
						if (!group.length) return null
						return (
							<section key={String(pinned)} className='mt-3 mb-[30px]'>
								<h2 className='mb-3.5 flex items-center gap-2 text-[15px] font-semibold [&_svg]:text-(--accent)'>
									{pinned ? <Pin size={15} /> : <Clock3 size={15} />}
									{pinned ? '已置顶' : '最近打开'}
								</h2>
								<ul className={styles.books}>
									{group.map(item => (
										<BookItem key={item.draft ? 'draft:' + item.draft.id : 'book:' + item.book.id} item={item} {...commands} />
									))}
								</ul>
							</section>
						)
					})}
				</>
			)}
			{dragging && (
				<div className='bg-article border-brand pointer-events-none fixed inset-3 z-60 grid content-center justify-items-center gap-3 rounded-[20px] border-2 border-dashed'>
					<FolderOpen size={32} />
					松开以打开文档或文件夹
				</div>
			)}
			{commands.busy && ready && (
				<div
					className='bg-article pointer-events-none fixed bottom-8 left-1/2 z-60 flex -translate-x-1/2 items-center gap-2 rounded-full px-[18px] py-2.5 shadow-[0_6px_30px_var(--line)]'
					role='status'>
					<BookOpen size={16} />
					正在打开…
				</div>
			)}
		</main>
	)
}
