'use client'

import { BlockEdits } from '@winrisef/markdown-editor/block-edit'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { Copy, Download, Eraser, Ellipsis, FileText, RefreshCw, Save, X } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { toast } from 'sonner'
import { INIT_DELAY } from '@/consts'
import dynamic from 'next/dynamic'
import { SelectMenu } from '@/components/select-menu'
import { LocalFileActions } from '@/components/local-file-actions'
import { LocalFileBrowser } from '@/components/local-file-browser'
import type { SourceGuard } from '@/hooks/use-local-files'
import { useLocalDocument, type DocumentLocation } from '@/hooks/use-local-document'
import { downloadBlob } from '@/lib/download-blob'
import { watchRemovedDrafts, backupOnExit, clearExitBackup, listDrafts, putDraft, removeDraft, consumeDraft, draftSession, draftLocation, type MarkdownDraft } from '@/lib/markdown-drafts'
import { permission, pickSource, supportsPicker } from '@/lib/local-files/source'
import { markdownBlob, markdownStatistics, readMarkdown, saveMarkdown, Text, type MarkdownSnapshot, type MarkdownFormat } from '@winrisef/markdown-editor/document'

const MarkdownEditor = dynamic(() => import('./markdown/markdown-editor'), { ssr: false })

const defaultMarkdown = Text.of(['# Markdown 查看器', '', '把 Markdown 文件拖进来，或直接在正文中编辑。'])

// An exit-only recovery knows the text format but may have no disk snapshot.
type DocumentBase = MarkdownSnapshot | (MarkdownFormat & { doc?: never; source?: never }) | null
function isUnchanged(doc: Text, base: DocumentBase) {
	return base ? !!base.doc && doc.eq(base.doc) : doc.eq(defaultMarkdown)
}

// The tab owns the working copy and its file handle across App Router transitions.
const useBuffer = create(() => ({ markdown: defaultMarkdown, baseline: null as DocumentBase, saving: false, dirty: false }))
let locationOnReturn: DocumentLocation | undefined
type RecoveryPoint = {
	doc: Text
	baseline: DocumentBase
	record: MarkdownDraft
	clean: boolean
}

let latest: RecoveryPoint | undefined
let committed: RecoveryPoint | undefined
let writing: Promise<void> | undefined
let inFlight: RecoveryPoint | undefined
function nextDraftTime() {
	return Math.max(Date.now(), (latest?.record.time ?? 0) + 1)
}

function captureRecovery(edits: BlockEdits) {
	const { markdown, baseline } = useBuffer.getState()
	const snapshot = edits.snapshot(markdown)
	const doc = snapshot ?? markdown
	const pending = snapshot === null ? edits.pendingInput() : undefined
	const clean = !pending && isUnchanged(doc, baseline)
	const selected = locationOnReturn?.selected
	if (!latest && clean) return
	const previous = latest?.record
	if (latest && latest.baseline === baseline && latest.clean === clean && latest.doc.eq(doc) && previous?.path === selected?.path &&
		previous?.pending?.start === pending?.start && previous?.pending?.source === pending?.source &&
		previous?.pending?.value === pending?.value) return latest

	const source = selected?.workspace.source
	const record: MarkdownDraft = {
		id: draftSession().id, time: nextDraftTime(), name: selected?.entry.name ?? 'preview.md', path: selected?.path,
		sourceId: latest?.baseline === baseline && previous?.sourceId ? previous.sourceId : crypto.randomUUID(),
		file: selected?.entry.handle, directory: source?.kind === 'directory' ? source.handle : undefined,
		format: baseline ? { bom: baseline.bom, newline: baseline.newline } : undefined,
		content: markdownBlob(doc, baseline), original: baseline?.source, pending
	}
	return latest = { doc, baseline, record, clean }
}

function persistRecovery() {
	return writing ??= (async () => {
		while (latest && latest !== committed) {
			const point = inFlight = latest
			if (point.clean) await removeDraft(point.record.id)
			else await putDraft(point.record)
			committed = point
		}
		clearExitBackup()
	})().finally(() => { writing = undefined; inFlight = undefined })
}

const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
function updateDocument(markdown: Text, baseline = useBuffer.getState().baseline) {
	const dirty = !isUnchanged(markdown, baseline)
	if (dirty !== useBuffer.getState().dirty) {
		if (dirty) window.addEventListener('beforeunload', beforeUnload)
		else window.removeEventListener('beforeunload', beforeUnload)
	}
	useBuffer.setState({ markdown, baseline, dirty })
}

function MarkdownStatus({ markdown, bom, cursorLine, source, switchMode }: { markdown: Text; bom?: boolean; cursorLine: number; source: boolean; switchMode: (source: boolean) => void }) {
	const [mounted, setMounted] = useState(false)
	useLayoutEffect(() => { setMounted(true) }, [])
	const deferred = useDeferredValue(markdown)
	const { words, characters } = useMemo(() => markdownStatistics(deferred), [deferred])
	if (!mounted) return null
	return createPortal(
		<footer aria-label='文档统计' className='border-border bg-article text-secondary fixed right-0 bottom-0 z-40 flex max-w-full flex-wrap items-center justify-end gap-x-3 gap-y-1 rounded-tl-lg border-t border-l px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] text-xs tabular-nums backdrop-blur-md'>
			<div role="group" aria-label="编辑模式" className="inline-flex rounded border border-border">
				{(['排版', '原文'] as const).map((label, i) => <button key={label} type="button" aria-pressed={source === (i === 1)}
					className="rounded px-2 py-0.5 aria-pressed:bg-brand/15 aria-pressed:text-brand"
					onPointerDown={event => event.preventDefault()} onClick={() => switchMode(i === 1)}>{label}</button>)}
			</div>
			<span title='当前光标行 / Markdown 总行数'>行数 {cursorLine.toLocaleString('zh-CN')}/{markdown.lines.toLocaleString('zh-CN')}</span>
			<span title='中文按字、英文按单词统计'>字数 {words.toLocaleString('zh-CN')}</span>
			<span title='包含标点、空格、换行及 Markdown 语法符号'>字符数 {characters.toLocaleString('zh-CN')}</span>
			<span>{bom ? 'UTF-8 BOM' : 'UTF-8'}</span>
		</footer>, document.body
	)
}

export function MarkdownTool() {
	const shouldReduceMotion = useReducedMotion()
	const { markdown, baseline, saving, dirty } = useBuffer()
	const [document, setDocument] = useState<{ id: number; anchor?: string }>({ id: 0 })
	const [cursorLine, setCursorLine] = useState(1)
	const [editingName, setEditingName] = useState(false)
	const [draftFailed, setDraftFailed] = useState(false)
	const [draftDirty, setDraftDirty] = useState(false)
	const scheduleDraft = useRef<() => void>(() => {})
	const [edits] = useState(() => new BlockEdits(changed => {
		setDraftDirty(changed)
		scheduleDraft.current()
	}))
	const [available, setAvailable] = useState<MarkdownDraft[]>([])
	const [hiddenDrafts, setHiddenDrafts] = useState<string[]>([])
	useLayoutEffect(() => {
		try { setHiddenDrafts(sessionStorage.getItem('markdown-hidden-drafts')?.split('\n') ?? []) } catch {}
	}, [])
	const visibleDrafts = available.filter(draft => !hiddenDrafts.includes(draft.id))
	function hideDrafts(ids: string[]) {
		setHiddenDrafts(ids)
		try { sessionStorage.setItem('markdown-hidden-drafts', ids.join('\n')) } catch {}
	}
	useLayoutEffect(() => {
		if (!draftDirty) return
		const warn = (event: BeforeUnloadEvent) => beforeUnload(event)
		window.addEventListener('beforeunload', warn)
		return () => window.removeEventListener('beforeunload', warn)
	}, [draftDirty])
	const guard: SourceGuard = async (action, replacesDocument = true) => {
		if (!await edits.flush()) return
		if (saving || replacesDocument && useBuffer.getState().dirty && !window.confirm('当前 Markdown 有未保存的修改，是否放弃后继续？')) return
		await action()
	}
	const local = useLocalDocument(async (file, _entry, signal, anchor) => {
		const snapshot = await readMarkdown(file, signal)
		signal.throwIfAborted()
		updateDocument(snapshot.doc, snapshot)
		setDocument(previous => ({ id: previous.id + 1, anchor }))
	}, guard, locationOnReturn)
	const { access, selected } = local
	const fileName = selected?.entry.name ?? 'preview.md'
	const handle = selected?.entry.handle
	useLayoutEffect(() => {
		const previous = locationOnReturn?.selected
		locationOnReturn = { selected, current: access.current }
		if (selected?.entry.handle && previous?.entry.handle === selected.entry.handle && previous.path !== selected.path) {
			scheduleDraft.current()
		}
		setEditingName(false)
	}, [selected, access.current])
	useLayoutEffect(() => {
		let mounted = true, timer: ReturnType<typeof setTimeout> | undefined, warned = false
		const failed = () => {
			if (mounted) setDraftFailed(true)
			if (!warned) toast.warning('浏览器无法保存恢复草稿，请及时保存或下载文档')
			warned = true
		}
		const unwatch = watchRemovedDrafts(ids => setAvailable(drafts => drafts.filter(draft => !ids.includes(draft.id))))
		void listDrafts(failed).then(drafts => { if (mounted) setAvailable(drafts) }).catch(failed)
		const checkpoint = (exiting = false) => {
			clearTimeout(timer)
			timer = undefined
			const point = captureRecovery(edits)
			if (!point || point === committed) return
			if (exiting) {
				const { id, time, sourceId, name, path, pending } = point.record
				// A delta must apply both before and after any outstanding transaction.
				const base = !point.clean && committed && !committed.clean && (!inFlight || inFlight === point) ? committed : undefined
				try {
					backupOnExit({ id, time, sourceId, name, path, pending, deleted: point.clean, bom: point.baseline?.bom ?? false,
						newline: point.baseline?.newline ?? '\n' }, point.clean ? '' : point.doc.toString(), base && { time: base.record.time, text: base.doc.toString() })
				} catch { failed() }
			}
			void persistRecovery().then(() => { if (mounted) setDraftFailed(false) }).catch(failed)
		}
		scheduleDraft.current = () => { timer ??= setTimeout(checkpoint, 350) }
		const unsubscribe = useBuffer.subscribe((next, prev) => {
			if (next.markdown !== prev.markdown || next.baseline !== prev.baseline) {
				if (!next.dirty) checkpoint()
				else scheduleDraft.current()
			}
		})
		const onExit = () => checkpoint(true)
		const hidden = () => { if (window.document.visibilityState === 'hidden') onExit() }
		window.document.addEventListener('visibilitychange', hidden)
		window.addEventListener('pagehide', onExit)
		return () => {
			mounted = false
			unwatch()
			if (timer !== undefined) checkpoint()
			scheduleDraft.current = () => {}
			unsubscribe()
			window.removeEventListener('pagehide', onExit)
			window.document.removeEventListener('visibilitychange', hidden)
		}
	}, [edits])
	const restoreDraft = (draft: MarkdownDraft) => local.access.run(signal => guard(async () => {
		const [content, original] = await Promise.all([readMarkdown(draft.content, signal),
			draft.original ? readMarkdown(draft.original, signal) : null])
		signal.throwIfAborted()
		// Claim a private working copy before retiring the saved recovery point.
		if (writing) await writing
		const record = { ...draft, id: draftSession().id, time: nextDraftTime() }
		await consumeDraft(draft, record)
		// Successful recovery owns the buffer even if storage cleanup fails.
		try { clearExitBackup() } catch { setDraftFailed(true) }
		const base = original ? { ...original, ...draft.format } : draft.path ? draft.format ?? { bom: content.bom, newline: content.newline } : null
		latest = committed = { doc: content.doc, baseline: base, record, clean: false }
		edits.restore(record.pending)
		setDraftDirty(!!record.pending)
		locationOnReturn = draftLocation(draft)
		local.restoreLocation(locationOnReturn)
		updateDocument(content.doc, base)
		setDocument(previous => ({ id: previous.id + 1 }))
		setAvailable(items => items.filter(item => item.id !== draft.id))
	}))
	const discardDraft = (draft: MarkdownDraft) => access.run(async () => {
		if (!window.confirm(`丢弃“${draft.path ?? draft.name}”的草稿？此操作无法撤销。`)) return
		await consumeDraft(draft)
		setAvailable(items => items.filter(item => item.id !== draft.id))
	})
	// Take the snapshot after composition and pending block edits have committed.
	const currentDocument = async () => await edits.flush() ? useBuffer.getState() : null
	const reconnect = () => access.run(async signal => {
		const entry = await pickSource('toolbox-markdown', 'file', 'file')
		if (entry.kind !== 'file' || entry.name !== fileName) throw new Error('请选择原文件 ' + fileName)
		const disk = await readMarkdown(await entry.getFile(), signal)
		const current = await currentDocument()
		signal.throwIfAborted()
		if (!current?.baseline || current.baseline.doc) return
		if (!current.markdown.eq(disk.doc) && !window.confirm('已恢复的草稿与所选文件内容不同。关联后可用“保存原文件”覆盖当前磁盘版本。继续关联？')) return
		const workspace = { source: entry, path: entry.name }
		locationOnReturn = { current: workspace, selected: { workspace, path: entry.name, entry } }
		local.restoreLocation(locationOnReturn)
		updateDocument(current.markdown, { ...disk, bom: current.baseline.bom, newline: current.baseline.newline })
	})
	const save = async () => {
		const current = await currentDocument()
		if (!current) return
		const { markdown, baseline, saving, dirty } = current
		if (!handle || !baseline?.doc || saving || access.busy || !dirty) return
		useBuffer.setState({ saving: true })
		try {
			if (await permission(handle, 'readwrite', true) !== 'granted') throw new Error('未获得写入权限')
			const snapshot = await saveMarkdown(handle, markdown, baseline)
			if (!snapshot) throw new Error('文件已被其他程序修改，请先下载当前内容，再刷新文件。')
			updateDocument(useBuffer.getState().markdown, snapshot)
			toast.success('已保存到原文件')
		} catch (error) { toast.error(error instanceof Error ? error.message : '文件保存失败') }
		finally { useBuffer.setState({ saving: false }) }
	}
	const download = async () => {
		const current = await currentDocument()
		if (current) downloadBlob(markdownBlob(current.markdown, current.baseline), fileName)
	}
	useLayoutEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 's') return
			event.preventDefault()
			if (saving || access.busy || event.repeat) return
			if (handle) void save()
			else download()
		}
		window.addEventListener('keydown', onKeyDown)
		return () => window.removeEventListener('keydown', onKeyDown)
	})

	function openNote(href: string, wiki: boolean) {
		if (selected?.workspace.source.kind !== 'directory') {
			toast.info('选择笔记所在目录后即可打开内部链接')
			return
		}
		const base = new URL(selected.path.split('/').map(encodeURIComponent).join('/'), 'file:///')
		try {
			const url = new URL(wiki && href.includes('/') && !href.startsWith('.') ? '/' + href : href, base)
			let path = decodeURIComponent(url.pathname.slice(1))
			if (wiki && !/\.md$/i.test(path)) path += '.md'
			local.follow(path, decodeURIComponent(url.hash.slice(1)))
		} catch { toast.error('无效的笔记路径') }
	}
	const copyMarkdown = async () => {
		const current = await currentDocument()
		if (current) await copyToClipboard(current.markdown.toString(), 'Markdown 已复制')
	}

	return (
		<motion.div
			initial={shouldReduceMotion ? false : { opacity: 0, y: 10 }}
			animate={{ opacity: 1, y: 0 }}
			transition={{ delay: INIT_DELAY }}
			onDragOver={access.dropHandlers.onDragOver}
			onDropCapture={event => {
				if (event.dataTransfer.types.includes('Files')) {
					event.stopPropagation()
					access.dropHandlers.onDrop(event)
				}
			}}
			className='min-w-0 max-sm:px-4'>
			<header className='mb-4 flex flex-wrap items-start justify-between gap-3'>
				<div className='flex min-h-8 min-w-0 max-w-full items-center gap-2'>
					<FileText size={18} className='text-brand shrink-0' />
					{editingName ? <input aria-label='文件名' className='min-w-0 rounded border border-brand bg-article px-1 font-semibold'
						defaultValue={fileName} autoFocus onFocus={event => {
							const dot = fileName.lastIndexOf('.')
							event.currentTarget.setSelectionRange(0, dot > 0 ? dot : fileName.length)
						}} onBlur={() => setEditingName(false)} onKeyDown={event => {
							if (event.nativeEvent.isComposing) return
							if (event.key === 'Escape') setEditingName(false)
							if (event.key === 'Enter') {
								setEditingName(false)
								void local.rename(event.currentTarget.value)
							}
						}} /> : <h2 className='min-w-0 truncate font-semibold' title={local.canRename ? '双击重命名，按 Enter 确认' : fileName}
						tabIndex={local.canRename ? 0 : undefined}
						onDoubleClick={() => {
							if (saving || access.busy) return
							if (local.canRename) setEditingName(true)
							else toast.info('当前打开方式无法重命名原文件')
						}} onKeyDown={event => {
							if (local.canRename && !saving && !access.busy && (event.key === 'F2' || event.key === 'Enter')) {
								event.preventDefault()
								setEditingName(true)
							}
						}}>{fileName}</h2>}
					{baseline && !baseline.doc && <span className="text-secondary text-xs">{supportsPicker('file')
						? <button type="button" className="text-brand" disabled={saving || access.busy} onClick={reconnect}>重新关联原文件</button>
						: '可下载恢复的文档'}</span>}
					{draftFailed && <span role="alert" className="text-xs">最新修改尚未备份，请保存或下载</span>}
					{(dirty || draftDirty) && <span className='text-secondary shrink-0 text-xs'>未保存</span>}
				</div>
				<LocalFileActions access={access} accept='.md,.markdown,text/markdown,text/plain' refresh={false} combinedPicker
					browse={access.current?.source.kind === 'directory' ? {
						expanded: local.browsing, controls: 'markdown-file-browser', setOpen: local.setBrowsing,
						content: <LocalFileBrowser id='markdown-file-browser' source={access.current.source} open={local.browsing} onSelect={local.choose} reading={access.busy} recommended={/\.md$/i} />
					} : undefined}>
					<SelectMenu ariaLabel='更多操作' leading={<Ellipsis size={17} />} triggerClassName='size-8 min-h-8 justify-center p-0'
						actions={[
							...(handle ? [{ label: saving ? '保存中…' : '保存原文件', icon: Save, disabled: !(dirty || draftDirty) || saving || access.busy, onSelect: save }] : []),
							...(access.current && !access.current.source.reselect ? [{ label: '刷新', icon: RefreshCw, disabled: access.busy, onSelect: local.refresh }] : []),
							...(visibleDrafts.length < available.length ? [{ label: '显示已关闭的草稿提示', onSelect: () => hideDrafts([]) }] : []),
							{ label: '复制', icon: Copy, onSelect: copyMarkdown },
							{ label: '下载', icon: Download, onSelect: download },
							{ label: '清空', icon: Eraser, disabled: saving || access.busy, onSelect: async () => { if (await edits.flush()) updateDocument(Text.empty) } }
						]} />
				</LocalFileActions>
			</header>

			{visibleDrafts.map(draft => <aside key={draft.id} aria-label="可恢复草稿" className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-border px-3 py-2 text-sm">
				<span className="min-w-0 break-all">{draft.path ?? draft.name} · {new Date(draft.time).toLocaleString('zh-CN')} 的未保存草稿</span>
				<span className="text-secondary">{Math.ceil(draft.content.size / 1024)} KB</span>
				<button type="button" className="text-brand" onClick={() => downloadBlob(draft.content, draft.name)}>下载</button>
				<button type="button" className="text-brand" disabled={saving || access.busy} onClick={() => void restoreDraft(draft)}>恢复</button>
				<button type="button" className="text-secondary hover:text-primary" disabled={saving || access.busy} onClick={() => void discardDraft(draft)}>丢弃</button>
				<button type="button" aria-label="关闭草稿提示" title="关闭草稿提示" className="text-secondary hover:text-primary ml-auto grid size-8 shrink-0 place-items-center rounded"
					onClick={() => hideDrafts(available.filter(item => item.id === draft.id || hiddenDrafts.includes(item.id)).map(item => item.id))}>
					<X size={16} aria-hidden="true" />
				</button>
			</aside>)}
			<MarkdownEditor edits={edits} key={document.id} onOpenFile={openNote} initialAnchor={document.anchor} local={selected ? { source: selected.workspace.source, path: selected.path } : undefined} value={markdown} onChange={updateDocument} onCursorLineChange={setCursorLine} readOnly={saving || access.busy}
				renderStatus={(source, switchMode) => <MarkdownStatus cursorLine={cursorLine} markdown={markdown} bom={baseline?.bom} source={source} switchMode={switchMode} />} />
		</motion.div>
	)
}
