'use client'

import { useDeferredValue, useEffect, useRef, useState } from 'react'
import { FileText, Maximize2, Minimize2 } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { toast } from 'sonner'
import { INIT_DELAY } from '@/consts'
import { ReadingProgressBar } from '@/components/reading-progress-bar'
import { LocalButton, LocalFileActions } from '@/components/local-file-actions'
import { LocalFileBrowser } from '@/components/local-file-browser'
import type { SourceGuard } from '@/hooks/use-local-files'
import { useLocalDocument } from '@/hooks/use-local-document'
import { downloadBlob } from '@/lib/download-blob'
import { permission } from '@/lib/local-files/source'
import { decodeText, saveTextSnapshot, type TextSnapshot } from '@/lib/local-files/text-file'
import { useMarkdownRender } from '@/hooks/use-markdown-render'

const defaultMarkdown = '# Markdown 查看器\n\n把 Markdown 文件拖进来，或直接在左侧编辑。'
const markdownRenderOptions = { worker: false } as const

export function MarkdownTool() {
	const shouldReduceMotion = useReducedMotion()
	const [markdown, setMarkdown] = useState(defaultMarkdown)
	const [fileName, setFileName] = useState('preview.md')
	const [baseline, setBaseline] = useState<TextSnapshot | null>(null)
	const [saving, setSaving] = useState(false)
	const dirty = markdown !== (baseline?.content ?? defaultMarkdown)
	const guard: SourceGuard = async (action, replacesDocument = true) => {
		if (saving || replacesDocument && dirty && !window.confirm('当前 Markdown 有未保存的修改，是否放弃后继续？')) return
		await action()
	}
	const local = useLocalDocument(async (file, entry, signal) => {
		const snapshot = await decodeText(file, Infinity)
		signal.throwIfAborted()
		setBaseline(snapshot)
		setFileName(entry.name)
		setMarkdown(snapshot.content)
	}, guard)
	const { access } = local
	const handle = local.selected?.entry.handle
	useEffect(() => {
		if (!dirty) return
		const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
		window.addEventListener('beforeunload', beforeUnload)
		return () => window.removeEventListener('beforeunload', beforeUnload)
	}, [dirty])
	const [isPreviewExpanded, setPreviewExpanded] = useState(false)
	const previewScrollRef = useRef<HTMLDivElement | null>(null)
	const previewContentRef = useRef<HTMLDivElement | null>(null)
	const deferredMarkdown = useDeferredValue(markdown)
	const { content, loading } = useMarkdownRender(deferredMarkdown, markdownRenderOptions)

	const save = async () => {
		if (!handle || !baseline || saving) return
		setSaving(true)
		try {
			if (await permission(handle, 'readwrite', true) !== 'granted') throw new Error('未获得写入权限')
			const snapshot = await saveTextSnapshot(handle, markdown, baseline, Infinity)
			if (!snapshot) throw new Error('文件已被其他程序修改，请先下载当前内容，再刷新文件。')
			setBaseline(snapshot)
			toast.success('已保存到原文件')
		} catch (error) { toast.error(error instanceof Error ? error.message : '文件保存失败') }
		finally { setSaving(false) }
	}

	const copyMarkdown = async () => {
		try {
			await navigator.clipboard.writeText(markdown)
			toast.success('Markdown 已复制')
		} catch {
			toast.error('复制失败，请手动复制')
		}
	}

	const paneHeader = 'flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/45 px-4'
	const previewToggle = (
		<LocalButton onClick={() => setPreviewExpanded(expanded => !expanded)} aria-expanded={isPreviewExpanded}>
			{isPreviewExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
			{isPreviewExpanded ? '返回编辑' : '展开预览'}
		</LocalButton>
	)

	return (
		<motion.div
			initial={shouldReduceMotion ? false : { opacity: 0, y: 10 }}
			animate={{ opacity: 1, y: 0 }}
			transition={{ delay: INIT_DELAY }}
			{...access.dropHandlers}
			className='min-w-0 max-sm:px-4'>
			<header className='mb-4 flex flex-wrap items-start justify-between gap-3'>
				<div className='flex min-h-8 min-w-0 max-w-full items-center gap-2'>
					<FileText size={18} className='text-brand shrink-0' />
					<h2 className='truncate font-semibold' title={fileName}>{fileName}</h2>
					{dirty && <span className='text-secondary shrink-0 text-xs'>未保存</span>}
				</div>
				<LocalFileActions access={access} accept='.md,.markdown,text/markdown,text/plain' refresh={local.refresh}
					browse={access.current?.source.kind === 'directory' ? () => local.setBrowsing(true) : undefined}>
					{handle && <LocalButton className='text-brand' disabled={!dirty || saving || access.busy} onClick={() => void save()}>{saving ? '保存中…' : '保存原文件'}</LocalButton>}
					<LocalButton onClick={() => void copyMarkdown()}>复制</LocalButton>
					<LocalButton onClick={() => downloadBlob(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }), fileName || 'preview.md')}>下载</LocalButton>
					<LocalButton className='hover:text-rose-500' disabled={saving || access.busy} onClick={() => setMarkdown('')}>清空</LocalButton>
				</LocalFileActions>
			</header>

			<div className={`grid h-[max(24rem,calc(100dvh-17rem))] overflow-hidden rounded-xl border border-border ${isPreviewExpanded ? '' : 'lg:grid-cols-2'}`}>
				{!isPreviewExpanded && <section className='flex min-h-0 min-w-0 flex-col lg:border-r lg:border-border'>
					<div className={paneHeader}>
						<label htmlFor='markdown-source' className='text-sm font-medium'>Markdown 源文</label>
						<div className='lg:hidden'>{previewToggle}</div>
					</div>
					<textarea id='markdown-source' value={markdown} readOnly={saving || access.busy}
						onChange={event => setMarkdown(event.target.value)} spellCheck={false}
						className='text-primary min-h-0 w-full flex-1 resize-none bg-background/20 p-4 font-mono text-sm leading-6 outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand/50' />
				</section>}

				<section className={`min-h-0 min-w-0 flex-col ${isPreviewExpanded ? 'flex' : 'hidden lg:flex'}`}>
					<div className={paneHeader}>
						<h3 className='text-sm font-medium'>预览</h3>
						{previewToggle}
					</div>
					<div ref={previewScrollRef} className='relative min-h-0 flex-1 overflow-auto'>
						<ReadingProgressBar scrollContainerRef={previewScrollRef} contentRef={previewContentRef} embedded className='-mb-4 max-lg:hidden' />
						<div ref={previewContentRef} className='prose max-w-none p-4 [&>:first-child]:mt-0!'>
							{loading ? <div className='text-secondary text-sm'>渲染中...</div> : content}
						</div>
					</div>
				</section>
			</div>
			{access.current?.source.kind === 'directory' && <LocalFileBrowser source={access.current.source} open={local.browsing} onClose={() => local.setBrowsing(false)} onSelect={local.choose} reading={access.busy} selectionError={access.error} recommended={/\.(?:md|markdown|mdown|mdx|txt)$/i} />}
		</motion.div>
	)
}
