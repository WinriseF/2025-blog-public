'use client'

import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { FilePlus2, FileText, FolderOpen, HardDrive, Link2Off, RefreshCw, X, type LucideIcon } from 'lucide-react'
import type { LocalAccess } from '@/hooks/use-local-files'
import { allowsKind, type EntryKind } from '@/lib/local-files/policy'
import { supportsPicker } from '@/lib/local-files/source'
import { SelectMenu } from './select-menu'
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
	refresh?: boolean
	combinedPicker?: boolean
	browse?: { expanded: boolean; controls: string; setOpen: (open: boolean) => void; content: ReactNode }
}

export function LocalFileActions({ access, children, accept, fileLabel = '选择文件', layout = 'panel', refresh = true, combinedPicker, browse }: Props) {
	const browseRef = useRef<HTMLDivElement>(null)
	const inputs = useRef<Partial<Record<EntryKind, HTMLInputElement | null>>>({})
	useEffect(() => {
		if (!browse?.expanded) return
		const closeOutside = (event: PointerEvent) => {
			if (!browseRef.current?.contains(event.target as Node)) browse.setOpen(false)
		}
		const closeOnEscape = (event: KeyboardEvent) => {
			if (event.key === 'Escape') browse.setOpen(false)
		}
		document.addEventListener('pointerdown', closeOutside)
		document.addEventListener('keydown', closeOnEscape)
		return () => {
			document.removeEventListener('pointerdown', closeOutside)
			document.removeEventListener('keydown', closeOnEscape)
		}
	}, [browse])
	const compact = layout === 'menu'
	const folderLabel = access.input === 'directory' ? '选择文件夹' : '选择目录'
	const refreshLabel = access.input === 'file' ? '重新打开文件' : '刷新'
	const remembered = access.saved
	const bound = remembered && access.current?.savedId === remembered.id
	const pickers = (['file', 'directory'] as const).filter(kind => allowsKind(access.input, kind)).map(kind => {
		const label = kind === 'file' ? fileLabel : folderLabel
		const reselect = access.current?.source.reselect
		return {
			kind, inputLabel: label, label: reselect && allowsKind(reselect, kind) ? '重新' + label : label,
			icon: kind === 'file' ? FilePlus2 : FolderOpen,
			onSelect() {
				if (supportsPicker(kind)) void access.pick(kind)
				else inputs.current[kind]?.click()
			}
		}
	})
	const actions = (
		<>
			{pickers.map(({ kind, inputLabel }) => (
				<input key={kind} ref={input => { inputs.current[kind] = input }} type='file' hidden aria-label={inputLabel} multiple={access.input === 'mixed'}
					{...(kind === 'directory' ? { webkitdirectory: '' } : { accept })}
					onChange={({ currentTarget }) => {
						void access.importFiles(Array.from(currentTarget.files || []))
						currentTarget.value = ''
					}} />
			))}
			<div className={cn(layout === 'launch' ? 'grid gap-2' : 'flex flex-wrap items-center gap-2', browse && 'relative')}>
				{combinedPicker ? (
					<SelectMenu ariaLabel='选择' label='选择' leading={<FilePlus2 size={14} />} disabled={access.busy}
						triggerClassName='min-h-8 border-brand bg-brand text-white' actions={[
							...pickers,
							...(remembered ? [
								{ label: '恢复访问', icon: RefreshCw, onSelect: access.restore },
								{ label: '解绑', icon: Link2Off, title: '取消记住位置，不删除本地文件', onSelect: access.forget }
							] : [])
						]} />
				) : pickers.map(({ kind, label, icon: Icon, onSelect }) => (
					<LocalButton key={kind} disabled={access.busy} onClick={onSelect}
						className={layout === 'launch' ? 'bg-background/45 text-primary min-h-12 gap-2 px-5 text-sm font-semibold' : kind === 'file' && layout === 'panel' ? 'bg-brand border-brand text-white' : undefined}>
						<Icon size={layout === 'launch' ? 18 : 14} /> {label}
					</LocalButton>
				))}
				{browse && (
					<div ref={browseRef} className='shrink-0 sm:relative'>
						<LocalButton disabled={access.busy} aria-expanded={browse.expanded} aria-controls={browse.controls} className='aria-expanded:border-brand/50 aria-expanded:bg-brand/10' onClick={() => browse.setOpen(!browse.expanded)}>
							<FolderOpen size={14} /> 浏览文件
						</LocalButton>
						{browse.content}
					</div>
				)}
				{refresh && access.current && !access.current.source.reselect && (
					<LocalButton disabled={access.busy} title='重新读取当前来源' onClick={() => void access.refresh()}>
						<RefreshCw size={14} aria-hidden='true' /> {refreshLabel}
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
	if (!compact) return <div className={cn('flex min-w-0 flex-col gap-2', combinedPicker && 'ms-auto')}>{actions}</div>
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
