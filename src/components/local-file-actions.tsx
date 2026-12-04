'use client'

import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { ChevronDown, FilePlus2, FileText, FolderOpen, HardDrive, Link2Off, RefreshCw, X, type LucideIcon } from 'lucide-react'
import type { LocalAccess } from '@/hooks/use-local-files'
import { allowsKind, type EntryKind } from '@/lib/local-files/policy'
import { supportsPicker } from '@/lib/local-files/source'
import { cn } from '@/lib/utils'

const buttonClass =
	'border-border hover:border-brand/50 inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition disabled:opacity-40'

export function LocalButton({ className, iconLabel, ...props }: ComponentProps<'button'> & { iconLabel?: string }) {
	return <button type='button' aria-label={iconLabel} title={iconLabel} {...props} className={cn(buttonClass, iconLabel && 'size-8 shrink-0 p-0', className)} />
}

type RecentItem = { id: string; name: string; Icon: LucideIcon; open: () => void; remove: () => void }

export function RecentList({ items, busy, compact }: { items: RecentItem[]; busy: boolean; compact?: boolean }) {
	return (
		<section aria-label='最近打开' className={cn('min-w-0 border-t border-border', compact ? 'pt-2' : 'mt-2 pt-3')}>
			<h3 className='mb-1.5 text-xs font-medium text-secondary'>最近打开</h3>
			{items.length ? (
				<ul className='scrollbar-none max-h-32 overflow-y-auto overscroll-contain font-sans text-xs'>
					{items.map(({ id, name, Icon, open, remove }) => (
						<li key={id} className='flex items-center gap-1'>
							<button type='button' disabled={busy} title={name}
								onClick={open}
								className='hover:bg-brand/10 flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded px-1 text-left'>
								<Icon size={14} /><span className='truncate'>{name}</span>
							</button>
							<button type='button' disabled={busy} aria-label={`从最近打开中移除 ${name}`}
								title='从最近打开中移除' onClick={remove}
								className='text-secondary hover:bg-brand/10 grid size-8 shrink-0 place-items-center rounded'><X size={14} /></button>
						</li>
					))}
				</ul>
			) : !busy && <span className='text-xs text-secondary'>暂无最近打开记录</span>}
		</section>
	)
}

type Props = {
	children?: ReactNode
	access: LocalAccess
	accept?: string
	fileLabel?: string
	layout?: 'panel' | 'launch' | 'menu'
	refresh?: false | (() => void)
	refreshIconOnly?: boolean
	combinedPicker?: boolean
	browse?: { expanded: boolean; controls: string; setOpen: (open: boolean) => void; content: ReactNode }
}

function SourcePicker({ access, kind, label, accept, layout, closeMenu }: Props & { kind: EntryKind; label: string; closeMenu?: () => void }) {
	const fallback = useRef<HTMLInputElement>(null)
	const directory = kind === 'directory'
	const Icon = directory ? FolderOpen : FilePlus2
	const large = layout === 'launch'
	const reselect = access.current?.source.reselect
	return (
		<>
			<input ref={fallback} type='file' hidden aria-label={label} multiple={access.input === 'mixed'}
				{...(directory ? { webkitdirectory: '' } : { accept })}
				onChange={({ currentTarget }) => {
					void access.importFiles(Array.from(currentTarget.files || []))
					currentTarget.value = ''
				}} />
			<LocalButton disabled={access.busy}
				className={closeMenu ? 'hover:bg-brand/10 w-full justify-start border-transparent px-2' : large ? 'bg-background/45 text-primary min-h-12 gap-2 px-5 text-sm font-semibold' : !directory && layout === 'panel' ? 'bg-brand border-brand text-white' : undefined}
				onClick={() => {
					closeMenu?.()
					if (supportsPicker(kind)) void access.pick(kind)
					else fallback.current?.click()
				}}>
				<Icon size={large ? 18 : 14} /> {reselect && allowsKind(reselect, kind) ? '重新' + label : label}
			</LocalButton>
		</>
	)
}

export function LocalFileActions({ access, children, accept, fileLabel = '选择文件', layout = 'panel', refresh, refreshIconOnly, combinedPicker, browse }: Props) {
	const browseRef = useRef<HTMLDivElement>(null)
	const pickerRef = useRef<HTMLDivElement>(null)
	const pickerId = useId()
	const [selecting, setSelecting] = useState(false)
	useEffect(() => {
		if (!browse?.expanded && !selecting) return
		const closeOutside = (event: PointerEvent) => {
			if (browse?.expanded && !browseRef.current?.contains(event.target as Node)) browse.setOpen(false)
			if (selecting && !pickerRef.current?.contains(event.target as Node)) setSelecting(false)
		}
		const closeOnEscape = (event: KeyboardEvent) => {
			if (event.key === 'Escape') {
				if (browse?.expanded) browse.setOpen(false)
				if (selecting) setSelecting(false)
			}
		}
		document.addEventListener('pointerdown', closeOutside)
		document.addEventListener('keydown', closeOnEscape)
		return () => {
			document.removeEventListener('pointerdown', closeOutside)
			document.removeEventListener('keydown', closeOnEscape)
		}
	}, [browse, selecting])
	const compact = layout === 'menu'
	const folderLabel = access.input === 'directory' ? '选择文件夹' : '选择目录'
	const refreshLabel = access.input === 'file' ? '重新打开文件' : '刷新'
	const remembered = access.saved
	const bound = remembered && access.current?.savedId === remembered.id
	const pickers = (['file', 'directory'] as const).filter(kind => allowsKind(access.input, kind)).map(kind => (
		<SourcePicker key={kind} access={access} kind={kind} label={kind === 'file' ? fileLabel : folderLabel} accept={accept} layout={layout} closeMenu={combinedPicker ? () => setSelecting(false) : undefined} />
	))
	const actions = (
		<>
			<div className={cn(layout === 'launch' ? 'grid gap-2' : 'flex flex-wrap items-center gap-2', browse && 'relative')}>
				{combinedPicker ? (
					<div ref={pickerRef} className='relative shrink-0'>
						<LocalButton disabled={access.busy} aria-expanded={selecting} aria-controls={pickerId} className='bg-brand border-brand text-white' onClick={() => setSelecting(open => !open)}>
							<FilePlus2 size={14} /> 选择 <ChevronDown size={12} />
						</LocalButton>
						<div id={pickerId} hidden={!selecting} className='bg-article border-border absolute top-full left-0 z-30 mt-1.5 w-40 rounded-xl border p-1.5 shadow-lg'>
							{pickers}
							{remembered && (
								<div className='border-border mt-1 border-t pt-1'>
									<LocalButton className='hover:bg-brand/10 w-full justify-start border-transparent px-2' disabled={access.busy} onClick={() => { setSelecting(false); void access.restore() }}>
										<RefreshCw size={14} /> 恢复访问
									</LocalButton>
									<LocalButton className='hover:bg-brand/10 w-full justify-start border-transparent px-2' disabled={access.busy} title='取消记住位置，不删除本地文件' onClick={() => { setSelecting(false); void access.forget() }}>
										<Link2Off size={14} /> 解绑
									</LocalButton>
								</div>
							)}
						</div>
					</div>
				) : pickers}
				{browse && (
					<div ref={browseRef} className='shrink-0 sm:relative'>
						<LocalButton disabled={access.busy} aria-expanded={browse.expanded} aria-controls={browse.controls} className='aria-expanded:border-brand/50 aria-expanded:bg-brand/10' onClick={() => browse.setOpen(!browse.expanded)}>
							<FolderOpen size={14} /> 浏览文件
						</LocalButton>
						{browse.content}
					</div>
				)}
				{refresh !== false && access.current && !access.current.source.reselect && (
					<LocalButton
						disabled={access.busy}
						iconLabel={refreshIconOnly ? refreshLabel : undefined}
						title='重新读取当前来源'
						onClick={refresh ?? (() => void access.refresh())}>
						<RefreshCw size={refreshIconOnly ? 16 : 14} aria-hidden='true' /> {!refreshIconOnly && refreshLabel}
					</LocalButton>
				)}
				{children}
			</div>
			{!combinedPicker && access.memory !== 'recent' && access.current && !bound && (
				<p className='text-secondary max-w-64 truncate text-xs' title={access.current.source.name}>
					本次打开：{access.current.source.name}
				</p>
			)}
			{access.memory === 'recent' && (
				<RecentList busy={access.busy} compact={compact} items={access.recent.map(file => ({
					id: file.id, name: file.handle.name, Icon: file.handle.kind === 'directory' ? FolderOpen : FileText,
					open: () => void access.openRecent(file), remove: () => void access.removeRecent(file.id)
				}))} />
			)}
			{!combinedPicker && remembered && (
				<div className='text-secondary flex min-w-0 flex-wrap items-center gap-2 text-xs'>
					<span className='max-w-56 truncate' title={remembered.handle.name}>
						已记住：{remembered.handle.name}
					</span>
					<button type='button' className='text-brand hover:underline disabled:opacity-40' disabled={access.busy} onClick={() => void access.restore()}>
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
			<summary className={buttonClass + ' cursor-pointer list-none'} title={access.input === 'directory' ? '选择或管理本地文件夹' : '选择、恢复或管理本地文件'}>
				<HardDrive size={14} />
				<span className='hidden sm:inline'>{access.input === 'directory' ? '本地文件夹' : '本地文件'}</span>
			</summary>
			<div className='bg-article border-border absolute top-full right-0 z-30 mt-2 flex w-[min(310px,85vw)] flex-col gap-3 rounded-xl border p-3 shadow-xl'>
				{actions}
			</div>
		</details>
	)
}
