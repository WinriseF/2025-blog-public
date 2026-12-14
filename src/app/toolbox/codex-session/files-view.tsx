'use client'

import { useDeferredValue, useMemo, useState, type CSSProperties } from 'react'
import { BookOpenText, ChevronRight, ChevronsDownUp, ChevronsUpDown, FileDiff, FileText, Folder, FolderOpen, List, ListTree, Search, X } from 'lucide-react'
import { SelectMenu, type SelectMenuOption } from '@/components/ui/select-menu'
import type { FileAudit, FileChangeOperation, FileRead } from '@/lib/codex-session/types'
import type { DetailSelection } from './detail-panel'
import { fileRows, fileTree, filterFiles, flatFileRows, type FileEntry, type FileMode, type FileRow, type OperationFilter } from './file-tree'
import { fileOperationLabels, formatLineChanges, formatNumber } from './format'
import { VirtualList } from './virtual-list'
import css from './files-view.module.css'

const codes: Record<FileChangeOperation, string> = { create: 'A', modify: 'M', move: 'R', delete: 'D' }
const operations: SelectMenuOption<OperationFilter>[] = [
	{ value: 'all', label: '全部变更' },
	...(Object.keys(codes) as FileChangeOperation[]).map(value => ({ value, label: fileOperationLabels[value] }))
]
const emptyMessages: Record<FileMode, string> = {
	all: '没有记录到文件操作',
	changes: '没有成功的文件变更',
	reads: '没有明确的文件读取记录'
}
const expanded: ReadonlySet<string> = new Set()

function indent(depth: number) {
	return { '--level': Math.min(depth, 10) } as CSSProperties
}

type Props = {
	audit: FileAudit
	files: FileEntry[]
	cwd?: string
	selected?: string
	onSelect: (selection: DetailSelection) => void
}

function FileStats({ audit }: { audit: FileAudit }) {
	const additions = audit.changes.reduce((total, file) => total + file.additions, 0)
	const deletions = audit.changes.reduce((total, file) => total + file.deletions, 0)
	const stats = [
		['修改文件', audit.changes.length],
		['成功补丁', audit.patchAttempts - audit.failedPatchAttempts],
		['失败补丁', audit.failedPatchAttempts],
		['补丁新增 / 删除行', formatLineChanges(additions, deletions)],
		['读取文件', audit.reads.length],
		['读取 / 搜索操作', `${formatNumber(audit.readOperations)} / ${formatNumber(audit.searchOperations)}`]
	] as const
	return (
		<div className='border-border mb-5 grid grid-cols-2 border-y sm:grid-cols-3 xl:grid-cols-6'>
			{stats.map(([label, value], index) => (
				<div key={label} className={`min-w-0 px-3 py-3 ${index > 0 ? 'xl:border-border xl:border-l' : ''}`}>
					<p className='text-secondary truncate text-[10px]'>{label}</p>
					<p
						className={`mt-1 truncate text-base font-semibold ${label === '失败补丁' && value ? 'text-rose-500' : label === '补丁新增 / 删除行' ? 'text-sm' : ''}`}>
						{typeof value === 'number' ? formatNumber(value) : value}
					</p>
				</div>
			))}
		</div>
	)
}

function Delta({ additions, deletions }: { additions: number; deletions: number }) {
	if (!additions && !deletions) return null
	return (
		<span className={css.delta}>
			{additions > 0 && <span data-add>+{formatNumber(additions)}</span>}
			{deletions > 0 && <span data-delete>−{formatNumber(deletions)}</span>}
		</span>
	)
}

function ReadCount({ count, occurrences }: { count: number; occurrences?: FileRead['occurrences'] }) {
	let failed = 0
	let unknown = 0
	for (const { status } of occurrences ?? []) {
		if (status === 'failed' || status === 'interrupted') failed++
		else if (status !== 'completed') unknown++
	}
	const summary = occurrences ? `读取 ${count} 次 · 成功 ${count - failed - unknown} · 失败 ${failed} · 未知 ${unknown}` : `读取 ${count} 次`
	return (
		<span className={css.reads} title={summary} aria-label={summary}>
			<BookOpenText size={14} />
			<span className={css.readLabel}>读取</span>
			{formatNumber(count)}
			{failed > 0 && <span className='text-rose-500'>失败 {failed}</span>}
			{unknown > 0 && <span className='text-amber-600'>未知 {unknown}</span>}
		</span>
	)
}

type FolderItemProps = {
	row: Extract<FileRow, { kind: 'folder' }>
	mode: FileMode
	open: boolean
	searching: boolean
	onToggle: () => void
}

function FolderItem({ row, mode, open, searching, onToggle }: FolderItemProps) {
	const Icon = open ? FolderOpen : Folder
	const { folder, depth, name } = row
	return (
		<button
			type='button'
			style={indent(depth)}
			className={css.directory}
			aria-expanded={open}
			data-root={depth === 0 || undefined}
			title={searching ? '搜索时自动展开' : name}
			disabled={searching}
			onClick={onToggle}>
			<ChevronRight size={14} className={css.chevron} />
			<Icon size={16} className='text-brand' />
			<span className={css.folderName}>{name}</span>
			<span className={css.count}>{formatNumber(folder.count)} 个文件</span>
			{mode !== 'reads' && <Delta additions={folder.additions} deletions={folder.deletions} />}
			{mode !== 'changes' && folder.reads > 0 && <ReadCount count={folder.reads} />}
		</button>
	)
}

type FileItemProps = Pick<Props, 'selected' | 'onSelect'> & {
	row: Extract<FileRow, { kind: 'file' }>
	mode: FileMode
	flat: boolean
}

function FileItem({ row, mode, flat, selected, onSelect }: FileItemProps) {
	const { file, name } = row
	const change = mode === 'reads' ? undefined : file.change
	const read = mode === 'changes' ? undefined : file.read
	const Icon = change ? FileDiff : FileText
	const readDetails = () => read && onSelect({ type: 'file-read', value: read })
	const label = change ? '查看变更' : '查看读取记录'
	return (
		<div className={css.file} style={indent(row.depth)} data-current={selected === file.key || undefined}>
			<button
				type='button'
				className={css.main}
				title={file.path}
				aria-label={label + ' ' + file.path}
				onClick={() => (change ? onSelect({ type: 'file-change', value: change }) : readDetails())}>
				<Icon size={15} className={change ? 'text-brand' : 'text-secondary'} />
				<span className={css.caption}>
					<span className='block truncate'>{name}</span>
					{flat && file.path !== name && <small>{file.path}</small>}
				</span>
				{change && (
					<>
						<span
							className={css.operations}
							title={change.operations.map(op => fileOperationLabels[op]).join(' / ') + ' · ' + change.patches.length + ' 次成功补丁'}>
							{change.operations.map(op => (
								<b key={op} data-op={op}>
									{codes[op]}
								</b>
							))}
						</span>
						<Delta additions={change.additions} deletions={change.deletions} />
					</>
				)}
				{read && !change && <ReadCount count={read.count} occurrences={read.occurrences} />}
			</button>
			{read && change && (
				<button className={css.readLink} type='button' aria-label={'查看读取记录 ' + file.path} onClick={readDetails}>
					<ReadCount count={read.count} occurrences={read.occurrences} />
				</button>
			)}
		</div>
	)
}

export function FilesView({ audit, files, cwd, selected, onSelect }: Props) {
	const [mode, setMode] = useState<FileMode>('all')
	const [flat, setFlat] = useState(false)
	const [query, setQuery] = useState('')
	const [operation, setOperation] = useState<OperationFilter>('all')
	const [closed, setClosed] = useState(expanded)
	const search = useDeferredValue(query.trim())
	const filtered = useMemo(() => filterFiles(files, mode, search, operation), [files, mode, search, operation])
	const tree = useMemo(() => (flat ? null : fileTree(filtered, cwd)), [flat, filtered, cwd])
	// Search temporarily reveals matching branches without changing the user's folds.
	const folds = search ? expanded : closed
	const rows = useMemo(() => (tree ? fileRows(tree.roots, folds) : flatFileRows(filtered)), [tree, folds, filtered])
	const filtering = !!search || (mode === 'changes' && operation !== 'all')
	const modes = [
		['all', '全部', files.length],
		['changes', '修改', audit.changes.length],
		['reads', '读取', audit.reads.length]
	] as const

	function toggle(key: string) {
		setClosed(previous => {
			const next = new Set(previous)
			if (!next.delete(key)) next.add(key)
			return next
		})
	}

	function renderRow(row: FileRow) {
		if (row.kind === 'file') return <FileItem row={row} flat={flat} mode={mode} selected={selected} onSelect={onSelect} />
		return <FolderItem row={row} mode={mode} open={!folds.has(row.key)} searching={!!search} onToggle={() => toggle(row.key)} />
	}

	return (
		<section className={css.view} aria-label='文件审计'>
			<FileStats audit={audit} />
			<div className={css.toolbar}>
				<div className={css.group} role='group' aria-label='文件审计类型'>
					{modes.map(([id, label, count]) => (
						<button type='button' key={id} aria-pressed={id === mode} onClick={() => setMode(id)}>
							{label} <span>{formatNumber(count)}</span>
						</button>
					))}
				</div>
				<label className={css.search}>
					<Search size={15} />
					<input type='search' value={query} onChange={event => setQuery(event.target.value)} placeholder='搜索文件名或路径' aria-label='搜索文件名或路径' />
					{query && (
						<>
							<span>{filtered.length}</span>
							<button type='button' aria-label='清除文件搜索' onClick={() => setQuery('')}>
								<X size={14} />
							</button>
						</>
					)}
				</label>
				{mode === 'changes' && (
					<SelectMenu compact value={operation} options={operations} onChange={setOperation} ariaLabel='筛选文件变更' className={css.operationFilter} />
				)}
				<div className={css.actions}>
					{tree && (
						<>
							<button type='button' aria-label='全部展开' title='全部展开' disabled={!!search || !closed.size} onClick={() => setClosed(expanded)}>
								<ChevronsUpDown size={16} />
							</button>
							<button type='button' aria-label='全部折叠' title='全部折叠' disabled={!!search || !rows.length} onClick={() => setClosed(tree.keys)}>
								<ChevronsDownUp size={16} />
							</button>
						</>
					)}
					<div className={css.group} role='group' aria-label='文件展示方式'>
						<button type='button' title='文件树' aria-label='文件树' aria-pressed={!flat} onClick={() => setFlat(false)}>
							<ListTree size={16} />
						</button>
						<button type='button' title='平级列表' aria-label='平级列表' aria-pressed={flat} onClick={() => setFlat(true)}>
							<List size={16} />
						</button>
					</div>
				</div>
			</div>
			<div className={css.list} data-flat={flat || undefined}>
				<VirtualList
					key={JSON.stringify([mode, flat, search, operation])}
					items={rows}
					getKey={row => row.key}
					estimateSize={flat ? 60 : 40}
					empty={filtering ? '没有匹配的文件' : emptyMessages[mode]}
					renderItem={renderRow}
				/>
			</div>
		</section>
	)
}
