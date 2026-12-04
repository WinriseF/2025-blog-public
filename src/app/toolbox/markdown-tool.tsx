'use client'

import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { useDeferredValue, useLayoutEffect, useMemo, useState } from 'react'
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
import { permission } from '@/lib/local-files/source'
import { markdownBlob, markdownStatistics, readMarkdown, saveMarkdown, Text, type MarkdownSnapshot } from '@winrisef/markdown-editor/document'

const MarkdownEditor = dynamic(() => import('./markdown/markdown-editor'), { ssr: false })

const defaultMarkdown = Text.of(['# Markdown 查看器', '', '把 Markdown 文件拖进来，或直接在正文中编辑。'])

// The tab owns the working copy and its file handle across App Router transitions.
const useBuffer = create(() => ({ markdown: defaultMarkdown, baseline: null as MarkdownSnapshot | null, saving: false, dirty: false }))
let locationOnReturn: DocumentLocation | undefined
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
	const guard: SourceGuard = async (action, replacesDocument = true) => {
		if (saving || replacesDocument && dirty && !window.confirm('当前 Markdown 有未保存的修改，是否放弃后继续？')) return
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
	const save = async () => {
		if (!handle || !baseline || saving) return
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
	const copyMarkdown = () => copyToClipboard(markdown.toString(), 'Markdown 已复制')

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
					{dirty && <span className='text-secondary shrink-0 text-xs'>未保存</span>}
				</div>
				<LocalFileActions access={access} accept='.md,.markdown,text/markdown,text/plain' refresh={local.refresh} refreshIconOnly combinedPicker
					browse={access.current?.source.kind === 'directory' ? {
						expanded: local.browsing, controls: 'markdown-file-browser', setOpen: local.setBrowsing,
						content: <LocalFileBrowser id='markdown-file-browser' source={access.current.source} open={local.browsing} onSelect={local.choose} reading={access.busy} recommended={/\.md$/i} />
					} : undefined}>
					{handle && <LocalButton iconLabel={saving ? '保存中…' : '保存原文件'} className='text-brand' disabled={!dirty || saving || access.busy} onClick={() => void save()}>
						{saving ? <LoaderCircle size={16} className='animate-spin' aria-hidden='true' /> : <Save size={16} aria-hidden='true' />}
					</LocalButton>}
					<LocalButton iconLabel='复制' onClick={() => void copyMarkdown()}><Copy size={16} aria-hidden='true' /></LocalButton>
					<LocalButton iconLabel='下载' onClick={() => downloadBlob(markdownBlob(markdown, baseline), fileName)}><Download size={16} aria-hidden='true' /></LocalButton>
					<LocalButton iconLabel='清空' className='hover:text-rose-500' disabled={saving || access.busy} onClick={() => updateDocument(Text.empty)}><Eraser size={16} aria-hidden='true' /></LocalButton>
				</LocalFileActions>
			</header>

			<MarkdownEditor key={document.id} onOpenFile={openNote} initialAnchor={document.anchor} local={selected ? { source: selected.workspace.source, path: selected.path } : undefined} value={markdown} onChange={updateDocument} readOnly={saving || access.busy} />
			<MarkdownStatus markdown={markdown} bom={baseline?.bom} />
		</motion.div>
	)
}
