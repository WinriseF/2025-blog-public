'use client'

import { useRef, type ComponentProps } from 'react'
import { FilePlus2, FileText, FolderOpen, HardDrive, Link2Off, RefreshCw, X } from 'lucide-react'
import type { LocalAccess, SourceGuard } from '@/hooks/use-local-files'
import { supportsPicker } from '@/lib/local-files/source'
import { cn } from '@/lib/utils'

const buttonClass =
	'border-border hover:border-brand/50 inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition disabled:opacity-40'

export function LocalButton({ className, ...props }: ComponentProps<'button'>) {
	return <button type='button' {...props} className={cn(buttonClass, className)} />
}

type Props = {
	access: LocalAccess
	guard?: SourceGuard
	accept?: string
	fileLabel?: string
	compact?: boolean
	refresh?: () => void
	browse?: () => void
}

export function LocalFileActions({ access, guard, accept, fileLabel = '选择文件', compact, refresh, browse }: Props) {
	const file = useRef<HTMLInputElement>(null)
	const folder = useRef<HTMLInputElement>(null)
	const remembered = access.saved
	const bound = remembered && access.current?.savedId === remembered.id
	const choose = (kind: 'file' | 'directory') => {
		if (supportsPicker(kind)) void access.pick(kind, guard)
		else (kind === 'file' ? file : folder).current?.click()
	}
	const change = (input: HTMLInputElement) => {
		void access.importFiles(Array.from(input.files || []), guard)
		input.value = ''
	}
	const actions = (
		<>
			<input ref={file} type='file' hidden multiple={!access.singleFile} accept={accept} aria-label={fileLabel} onChange={event => change(event.currentTarget)} />
			{!access.singleFile && <input ref={folder} type='file' hidden multiple {...{ webkitdirectory: '' }} aria-label='选择目录' onChange={event => change(event.currentTarget)} />}
			<div className='flex flex-wrap items-center gap-2'>
				<LocalButton className={compact ? undefined : 'bg-brand border-brand text-white'} disabled={access.busy} onClick={() => choose('file')}>
					<FilePlus2 size={14} /> {fileLabel}
				</LocalButton>
				{!access.singleFile && (
					<LocalButton disabled={access.busy} onClick={() => choose('directory')}>
						<FolderOpen size={14} /> 选择目录
					</LocalButton>
				)}
				{browse && (
					<LocalButton disabled={access.busy} onClick={browse}>
						<FolderOpen size={14} /> 浏览文件
					</LocalButton>
				)}
				{access.current && (
					<LocalButton
						disabled={access.busy}
						title='重新读取当前来源；普通文件导入需重新选择才能获得新内容'
						onClick={refresh ?? (() => void access.refresh(guard))}>
						<RefreshCw size={14} /> {access.singleFile ? '重新打开文件' : '刷新'}
					</LocalButton>
				)}
			</div>
			{!access.singleFile && access.current && !bound && (
				<p className='text-secondary max-w-64 truncate text-xs' title={access.current.source.name}>
					本次打开：{access.current.source.name}
				</p>
			)}
			{access.singleFile && (
				<section aria-label='最近打开' className={cn('min-w-0 border-t border-border', compact ? 'pt-2' : 'mt-2 pt-3')}>
					<h3 className='mb-1.5 text-xs font-medium text-secondary'>最近打开</h3>
					{access.recent.length ? (
						<ul className='scrollbar-none max-h-32 overflow-y-auto overscroll-contain'>
							{access.recent.map(file => (
								<li key={file.id} className='flex items-center gap-1'>
									<button type='button' disabled={access.busy} title={file.handle.name}
										onClick={() => void access.openRecent(file)}
										className='hover:bg-brand/10 flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded px-1 text-left'>
										<FileText size={14} /><span className='truncate'>{file.handle.name}</span>
									</button>
									<button type='button' disabled={access.busy} aria-label={`从最近打开中移除 ${file.handle.name}`}
										title='从最近打开中移除' onClick={() => void access.removeRecent(file.id)}
										className='text-secondary hover:bg-brand/10 grid size-8 shrink-0 place-items-center rounded'><X size={14} /></button>
								</li>
							))}
						</ul>
					) : !access.busy && <span className='text-xs text-secondary'>暂无最近打开的文件</span>}
				</section>
			)}
			{remembered && (
				<div className='text-secondary flex min-w-0 flex-wrap items-center gap-2 text-xs'>
					<span className='max-w-56 truncate' title={remembered.handle.name}>
						已记住：{remembered.handle.name}
					</span>
					<button type='button' className='text-brand hover:underline disabled:opacity-40' disabled={access.busy} onClick={() => void access.restore(guard)}>
						{bound ? '恢复访问' : '打开已记住的位置'}
					</button>
					<button
						type='button'
						className='hover:text-primary inline-flex items-center gap-1'
						disabled={access.busy}
						title='取消记住位置，不删除本地文件'
						onClick={() => void access.forget()}>
						<Link2Off size={13} /> 解绑
					</button>
				</div>
			)}
			{access.error && (
				<p role='alert' className='text-xs text-rose-500'>
					{access.error}
				</p>
			)}
		</>
	)
	if (!compact) return <div className='flex min-w-0 flex-col gap-2'>{actions}</div>
	return (
		<details
			className='text-primary relative shrink-0'
			onBlur={event => {
				// Disabling the clicked action during a file operation can blur it to nowhere.
				if (!event.relatedTarget && event.target.matches(':disabled')) return
				if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
			}}>
			<summary className={buttonClass + ' cursor-pointer list-none'} title='选择、恢复或管理本地文件'>
				<HardDrive size={14} />
				<span className='hidden sm:inline'>本地文件</span>
			</summary>
			<div className='bg-article border-border absolute top-full right-0 z-30 mt-2 flex w-[min(310px,85vw)] flex-col gap-3 rounded-xl border p-3 shadow-xl'>
				{actions}
			</div>
		</details>
	)
}
