'use client'

import { useEffect, useState } from 'react'
import { ChevronLeft, File, Folder } from 'lucide-react'
import { listDirectory, LOCAL_PAGE_SIZE, type LocalEntry, type LocalFile } from '@/lib/local-files/source'
import { LocalButton } from './local-file-actions'

export function LocalFileBrowser({
	id,
	source,
	open,
	onSelect,
	recommended,
	reading
}: {
	id: string
	source: LocalEntry
	open: boolean
	onSelect: (path: string, file: LocalFile) => void
	recommended: RegExp
	reading?: boolean
}) {
	const [path, setPath] = useState('')
	const [listing, setListing] = useState<LocalEntry[] | string | null>(null)
	const [search, setSearch] = useState('')
	const [page, setPage] = useState(0)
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
		? listing.filter(entry => (entry.kind === 'directory' || recommended.test(entry.name)) && entry.name.toLowerCase().includes(search.toLowerCase()))
		: []
	const message = listing === null ? '正在读取目录…' : typeof listing === 'string' ? listing : visible.length ? '' : '当前目录没有匹配的文件'
	const navigate = (next: string) => {
		setPath(next)
		setSearch('')
		setPage(0)
	}

	return (
		<section id={id} aria-label='浏览本地文件' hidden={!open} className='bg-article text-primary border-border absolute top-full right-0 z-30 mt-1.5 w-60 max-w-[calc(100vw-2rem)] rounded-xl border p-2 shadow-lg'>
			<header className='border-border flex items-center gap-1.5 border-b pb-2'>
				{path && (
					<LocalButton iconLabel='上一级' className='size-6 min-h-6' onClick={() => navigate(path.split('/').slice(0, -1).join('/'))}>
						<ChevronLeft size={14} />
					</LocalButton>
				)}
				<p className='min-w-0 flex-1 truncate text-xs font-medium' title={source.name + '/' + path}>
					{source.name}
					{path && '/' + path}
				</p>
			</header>
			<div className='my-2'>
				<input
					aria-label='搜索当前目录'
					value={search}
					onChange={event => {
						setSearch(event.target.value)
						setPage(0)
					}}
					placeholder='搜索当前目录'
					className='border-border bg-background/50 focus:border-brand min-w-0 w-full rounded-lg border px-2 py-1.5 text-xs outline-none'
				/>
			</div>
			<div className='max-h-48 min-h-8 overflow-y-auto'>
				{message ? (
					<p className={typeof listing === 'string' ? 'p-3 text-xs text-rose-500' : 'text-secondary p-3 text-xs'}>{message}</p>
				) : (
					visible.slice(page * LOCAL_PAGE_SIZE, (page + 1) * LOCAL_PAGE_SIZE).map(entry => (
						<button
							key={entry.name}
							type='button'
							disabled={reading}
							title={entry.name}
							className='hover:bg-brand/10 flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs disabled:opacity-40'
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
		</section>
	)
}
