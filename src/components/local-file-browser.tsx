'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, File, Folder, X } from 'lucide-react'
import { listDirectory, LOCAL_PAGE_SIZE, type LocalEntry, type LocalFile } from '@/lib/local-files/source'
import { LocalButton } from './local-file-actions'

export function LocalFileBrowser({
	source,
	open,
	onClose,
	onSelect,
	recommended,
	reading,
	selectionError
}: {
	source: LocalEntry
	open: boolean
	onClose: () => void
	onSelect: (path: string, file: LocalFile) => void
	recommended: RegExp
	reading?: boolean
	selectionError?: string
}) {
	const dialog = useRef<HTMLDialogElement>(null)
	const [path, setPath] = useState('')
	const [listing, setListing] = useState<LocalEntry[] | string | null>(null)
	const [search, setSearch] = useState('')
	const [all, setAll] = useState(false)
	const [page, setPage] = useState(0)
	useEffect(() => {
		if (open) dialog.current?.showModal()
		else dialog.current?.close()
	}, [open])
	useEffect(() => {
		setPath('')
		setSearch('')
		setPage(0)
	}, [source])
	useEffect(() => {
		if (!open) return
		const controller = new AbortController()
		setListing(null)
		void listDirectory(source, path, controller.signal).then(
			entries => {
				if (!controller.signal.aborted) setListing(entries)
			},
			error => {
				if (!controller.signal.aborted) setListing(error instanceof Error ? error.message : String(error))
			}
		)
		return () => controller.abort()
	}, [source, path, open])
	const visible = Array.isArray(listing)
		? listing.filter(entry => (entry.kind === 'directory' || all || recommended.test(entry.name)) && entry.name.toLowerCase().includes(search.toLowerCase()))
		: []
	const message = listing === null ? '正在读取目录…' : typeof listing === 'string' ? listing : visible.length ? '' : '当前目录没有匹配的文件'
	const navigate = (next: string) => {
		setPath(next)
		setSearch('')
		setPage(0)
	}

	return (
		<dialog
			ref={dialog}
			onCancel={event => {
				event.preventDefault()
				onClose()
			}}
			className='bg-article text-primary border-border fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border p-4 shadow-2xl backdrop:bg-black/40'>
			<header className='border-border flex items-center gap-2 border-b pb-3'>
				{path && (
					<LocalButton title='上一级' onClick={() => navigate(path.split('/').slice(0, -1).join('/'))}>
						<ChevronLeft size={16} />
					</LocalButton>
				)}
				<div className='min-w-0 flex-1'>
					<p className='font-medium'>选择本地文件</p>
					<p className='text-secondary truncate text-xs' title={source.name + '/' + path}>
						{source.name}
						{path && '/' + path}
					</p>
				</div>
				<LocalButton aria-label='关闭文件列表' onClick={onClose}>
					<X size={14} />
				</LocalButton>
			</header>
			<div className='my-3 flex items-center gap-2'>
				<input
					aria-label='搜索当前目录'
					value={search}
					onChange={event => {
						setSearch(event.target.value)
						setPage(0)
					}}
					placeholder='搜索当前目录'
					className='border-border bg-background/50 focus:border-brand min-w-0 flex-1 rounded-lg border px-3 py-2 text-xs outline-none'
				/>
				<label className='text-secondary flex shrink-0 items-center gap-1 text-xs'>
					<input
						type='checkbox'
						checked={all}
						onChange={event => {
							setAll(event.target.checked)
							setPage(0)
						}}
					/>{' '}
					所有文件
				</label>
			</div>
			<div className='max-h-[50dvh] min-h-20 overflow-y-auto'>
				{message ? (
					<p className={typeof listing === 'string' ? 'p-3 text-xs text-rose-500' : 'text-secondary p-3 text-xs'}>{message}</p>
				) : (
					visible.slice(page * LOCAL_PAGE_SIZE, (page + 1) * LOCAL_PAGE_SIZE).map(entry => (
						<button
							key={entry.name}
							type='button'
							disabled={reading}
							title={entry.name}
							className='hover:bg-brand/10 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs disabled:opacity-40'
							onClick={() => {
								const next = path ? path + '/' + entry.name : entry.name
								if (entry.kind === 'directory') navigate(next)
								else onSelect(next, entry)
							}}>
							{entry.kind === 'directory' ? <Folder size={16} className='text-brand shrink-0' /> : <File size={16} className='text-secondary shrink-0' />}
							<span className='truncate'>{entry.name}</span>
						</button>
					))
				)}
			</div>
			{visible.length > LOCAL_PAGE_SIZE && (
				<footer className='border-border mt-3 flex items-center justify-between gap-2 border-t pt-3 text-xs'>
					<LocalButton disabled={page === 0} onClick={() => setPage(page - 1)}>
						上一页
					</LocalButton>
					<span className='text-secondary'>
						{page + 1} / {Math.ceil(visible.length / LOCAL_PAGE_SIZE)} · {visible.length} 项
					</span>
					<LocalButton disabled={(page + 1) * LOCAL_PAGE_SIZE >= visible.length} onClick={() => setPage(page + 1)}>
						下一页
					</LocalButton>
				</footer>
			)}
			{selectionError && (
				<p className='mt-3 text-xs text-rose-500' role='alert'>
					{selectionError}
				</p>
			)}
		</dialog>
	)
}
