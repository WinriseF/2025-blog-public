'use client'

import { BlockEdits } from '@winrisef/markdown-editor/block-edit'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { Copy, Download, Eraser, FileText, LoaderCircle, Save } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { toast } from 'sonner'
import { INIT_DELAY } from '@/consts'
import dynamic from 'next/dynamic'
import { LocalButton, LocalFileActions } from '@/components/local-file-actions'
import { LocalFileBrowser } from '@/components/local-file-browser'
import type { SourceGuard } from '@/hooks/use-local-files'
import { useLocalDocument, type DocumentLocation } from '@/hooks/use-local-document'
import { downloadBlob } from '@/lib/download-blob'
import { listDrafts, putDraft, removeDraft, consumeDraft, draftSession, draftLocation, type MarkdownDraft } from '@/lib/markdown-drafts'
import { permission } from '@/lib/local-files/source'
import { markdownBlob, markdownStatistics, readMarkdown, saveMarkdown, Text, type MarkdownSnapshot } from '@winrisef/markdown-editor/document'

const MarkdownEditor = dynamic(() => import('./markdown/markdown-editor'), { ssr: false })

const defaultMarkdown = Text.of(['# Markdown 查看器', '', '把 Markdown 文件拖进来，或直接在正文中编辑。'])

// The tab owns the working copy and its file handle across App Router transitions.
const useBuffer = create(() => ({ markdown: defaultMarkdown, baseline: null as MarkdownSnapshot | null, saving: false, dirty: false }))
let locationOnReturn: DocumentLocation | undefined
// 'retry' keeps a failed write or removal eligible for the next checkpoint.
let recoveryCopy: { doc: Text; baseline: MarkdownSnapshot | null } | 'retry' | undefined
const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
function updateDocument(markdown: Text, baseline = useBuffer.getState().baseline) {
	const dirty = !markdown.eq(baseline?.doc ?? defaultMarkdown)
	if (dirty !== useBuffer.getState().dirty) {
		if (dirty) window.addEventListener('beforeunload', beforeUnload)
		else window.removeEventListener('beforeunload', beforeUnload)
	}
	useBuffer.setState({ markdown, baseline, dirty })
}

function MarkdownStatus({ markdown, bom }: { markdown: Text; bom?: boolean }) {
	const [mounted, setMounted] = useState(false)
	useLayoutEffect(() => { setMounted(true) }, [])
	const deferred = useDeferredValue(markdown)
	const { lines, words, characters } = useMemo(() => markdownStatistics(deferred), [deferred])
	if (!mounted) return null
	return createPortal(
		<footer aria-label='文档统计' className='border-border bg-article text-secondary fixed right-0 bottom-0 z-40 flex max-w-full flex-wrap items-center justify-end gap-x-3 gap-y-1 rounded-tl-lg border-t border-l px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] text-xs tabular-nums backdrop-blur-md'>
			<span title='Markdown 源文行数'>行数 {lines.toLocaleString('zh-CN')}</span>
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
	const [draftDirty, setDraftDirty] = useState(false)
	const scheduleDraft = useRef<() => void>(() => {})
	const [edits] = useState(() => new BlockEdits(changed => {
		setDraftDirty(changed)
		scheduleDraft.current()
	}))
	const [available, setAvailable] = useState<MarkdownDraft[]>([])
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
		locationOnReturn = { selected, current: access.current }
	}, [selected, access.current])
	useLayoutEffect(() => {
		const id = draftSession().id
		let mounted = true, timer: ReturnType<typeof setTimeout> | undefined, warned = false
		const failed = () => {
			if (!warned) toast.warning('浏览器无法保存恢复草稿，请及时保存或下载文档')
			warned = true
		}
		void listDrafts().then(drafts => { if (mounted) setAvailable(drafts) }).catch(failed)
		const checkpoint = () => {
			clearTimeout(timer)
			timer = undefined
			const { markdown, baseline } = useBuffer.getState()
			const candidate = edits.snapshot(markdown)
			if (candidate === null && recoveryCopy !== undefined) return
			const doc = candidate ?? markdown
			if (doc.eq(baseline?.doc ?? defaultMarkdown)) {
				if (recoveryCopy !== undefined) {
					recoveryCopy = undefined
					void removeDraft(id).catch(() => { recoveryCopy ??= 'retry'; failed() })
				}
				return
			}
			if (recoveryCopy && recoveryCopy !== 'retry' && recoveryCopy.baseline === baseline && recoveryCopy.doc.eq(doc)) return
			const copy = { doc, baseline }
			recoveryCopy = copy
			const selected = locationOnReturn?.selected
			const source = selected?.workspace.source
			void putDraft({ id, time: Date.now(), name: selected?.entry.name ?? 'preview.md',
				file: selected?.entry.handle, directory: source?.kind === 'directory' ? source.handle : undefined,
				path: selected?.path, content: markdownBlob(doc, baseline), original: baseline?.source }).catch(() => {
					if (recoveryCopy === copy) recoveryCopy = 'retry'
					failed()
				})
		}
		scheduleDraft.current = () => { timer ??= setTimeout(checkpoint, 350) }
		const unsubscribe = useBuffer.subscribe((next, prev) => {
			if (next.markdown !== prev.markdown || next.baseline !== prev.baseline) {
				if (!next.dirty) checkpoint()
				else scheduleDraft.current()
			}
		})
		const hidden = () => { if (window.document.visibilityState === 'hidden') checkpoint() }
		window.document.addEventListener('visibilitychange', hidden)
		window.addEventListener('pagehide', checkpoint)
		return () => {
			mounted = false
			if (timer !== undefined) checkpoint()
			scheduleDraft.current = () => {}
			unsubscribe()
			window.removeEventListener('pagehide', checkpoint)
			window.document.removeEventListener('visibilitychange', hidden)
		}
	}, [edits])
	const dismissDraft = async (draft: MarkdownDraft) => {
		await consumeDraft(draft)
		setAvailable(items => items.filter(item => item.id !== draft.id))
	}
	const restoreDraft = (draft: MarkdownDraft) => local.access.run(signal => guard(async () => {
		const [content, original] = await Promise.all([readMarkdown(draft.content, signal),
			draft.original ? readMarkdown(draft.original, signal) : null])
		signal.throwIfAborted()
		// Claim a private working copy before retiring the saved recovery point.
		await consumeDraft(draft, { ...draft, id: draftSession().id, time: Date.now() })
		// Once the move commits, the tab's persistent buffer must own the same copy.
		recoveryCopy = { doc: content.doc, baseline: original }
		locationOnReturn = draftLocation(draft)
		local.restoreLocation(locationOnReturn)
		updateDocument(content.doc, original)
		setDocument(previous => ({ id: previous.id + 1 }))
		setAvailable(items => items.filter(item => item.id !== draft.id))
	}))
	const save = async () => {
		if (!await edits.flush()) return
		const { markdown, baseline, saving, dirty } = useBuffer.getState()
		if (!handle || !baseline || saving || access.busy || !dirty) return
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
		if (!await edits.flush()) return
		const { markdown, baseline } = useBuffer.getState()
		downloadBlob(markdownBlob(markdown, baseline), fileName)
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
		if (await edits.flush()) await copyToClipboard(useBuffer.getState().markdown.toString(), 'Markdown 已复制')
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
					<h2 className='truncate font-semibold' title={fileName}>{fileName}</h2>
					{(dirty || draftDirty) && <span className='text-secondary shrink-0 text-xs'>未保存</span>}
				</div>
				<LocalFileActions access={access} accept='.md,.markdown,text/markdown,text/plain' refresh={local.refresh} refreshIconOnly combinedPicker
					browse={access.current?.source.kind === 'directory' ? {
						expanded: local.browsing, controls: 'markdown-file-browser', setOpen: local.setBrowsing,
						content: <LocalFileBrowser id='markdown-file-browser' source={access.current.source} open={local.browsing} onSelect={local.choose} reading={access.busy} recommended={/\.md$/i} />
					} : undefined}>
					{handle && <LocalButton iconLabel={saving ? '保存中…' : '保存原文件'} className='text-brand' disabled={!(dirty || draftDirty) || saving || access.busy} onClick={() => void save()}>
						{saving ? <LoaderCircle size={16} className='animate-spin' aria-hidden='true' /> : <Save size={16} aria-hidden='true' />}
					</LocalButton>}
					<LocalButton iconLabel='复制' onClick={() => void copyMarkdown()}><Copy size={16} aria-hidden='true' /></LocalButton>
					<LocalButton iconLabel='下载' onClick={download}><Download size={16} aria-hidden='true' /></LocalButton>
					<LocalButton iconLabel='清空' className='hover:text-rose-500' disabled={saving || access.busy} onClick={async () => { if (await edits.flush()) updateDocument(Text.empty) }}><Eraser size={16} aria-hidden='true' /></LocalButton>
				</LocalFileActions>
			</header>

			{available.map(draft => <aside key={draft.id} aria-label="可恢复草稿" className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-border px-3 py-2 text-sm">
				<span className="min-w-0 break-all">{draft.path ?? draft.name} · {new Date(draft.time).toLocaleString('zh-CN')} 的未保存草稿</span>
				<button type="button" className="text-brand" disabled={saving || access.busy} onClick={() => void restoreDraft(draft)}>恢复草稿</button>
				<button type="button" className="text-secondary" disabled={saving || access.busy} onClick={() => void access.run(() => dismissDraft(draft))}>丢弃草稿</button>
			</aside>)}
			<MarkdownEditor edits={edits} key={document.id} onOpenFile={openNote} initialAnchor={document.anchor} local={selected ? { source: selected.workspace.source, path: selected.path } : undefined} value={markdown} onChange={updateDocument} readOnly={saving || access.busy} />
			<MarkdownStatus markdown={markdown} bom={baseline?.bom} />
		</motion.div>
	)
}
