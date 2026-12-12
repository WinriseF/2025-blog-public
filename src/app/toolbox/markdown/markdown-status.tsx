'use client'

import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useReadingProgress } from '@/hooks/use-reading-progress'
import type { Book } from '@/lib/markdown-library'
import { createPortal } from 'react-dom'
import { ChevronRight, Info, Library, ListTree } from 'lucide-react'
import { markdownStatistics, type Text } from '@winrisef/markdown-editor/document'
import { goToHeading, loadDocumentOutline, type OutlineEntry, type EditorView } from '@winrisef/markdown-editor/outline'

const rowHeight = 32

function currentSection(entries: OutlineEntry[], position: number) {
	let lo = 0, hi = entries.length
	while (lo < hi) {
		const mid = (lo + hi) >>> 1
		if (entries[mid].from <= position) lo = mid + 1
		else hi = mid
	}
	return lo - 1
}

function OutlineList({ view, doc, close }: { view: EditorView; doc: Text; close: () => void }) {
	const [entries, setEntries] = useState<OutlineEntry[]>([])
	const [done, setDone] = useState(false)
	const [folded, setFolded] = useState(() => new Set<number>())
	const [reading, setReading] = useState(0)
	const [offset, setOffset] = useState(0)
	const list = useRef<HTMLDivElement>(null)
	const positioned = useRef(false)
	useEffect(() => {
		setEntries([])
		setDone(false)
		setFolded(new Set())
		positioned.current = false
		return loadDocumentOutline(view, (batch, complete) => {
			if (batch.length) setEntries(old => old.concat(batch))
			setDone(complete)
		})
	}, [view, doc])
	useLayoutEffect(() => {
		const update = () => setReading(view.lineBlockAtHeight(Math.max(0, 2 - view.documentTop)).to)
		update()
		window.addEventListener('scroll', update, { passive: true })
		return () => window.removeEventListener('scroll', update)
	}, [view, doc])

	const active = currentSection(entries, reading)
	const rows = useMemo(() => {
		const result: { entry: OutlineEntry; branch: boolean; depth: number }[] = []
		const parents: number[] = []
		let hiddenLevel = 7
		for (let i = 0; i < entries.length; i++) {
			const entry = entries[i]
			if (entry.level > hiddenLevel) continue
			while (parents.length && parents[parents.length - 1] >= entry.level) parents.pop()
			result.push({ entry, depth: parents.length, branch: (entries[i + 1]?.level ?? 0) > entry.level })
			parents.push(entry.level)
			hiddenLevel = folded.has(entry.from) ? entry.level : 7
		}
		return result
	}, [entries, folded])
	const activeFrom = entries[active]?.from
	useLayoutEffect(() => {
		if (!list.current || positioned.current || active < 0 || (!done && active === entries.length - 1)) return
		list.current.scrollTop = Math.max(0, active * rowHeight - list.current.clientHeight / 2)
		positioned.current = true
	}, [entries, done, active])
	function toggleBranch(from: number) {
		setFolded(old => {
			const next = new Set(old)
			if (next.has(from)) next.delete(from)
			else next.add(from)
			return next
		})
	}

	function selectHeading(from: number) {
		if (doc !== view.state.doc) return
		close()
		goToHeading(view, from, !matchMedia('(pointer: coarse)').matches)
	}
	const first = Math.max(0, Math.min(rows.length - 1, Math.floor(offset / rowHeight) - 2))
	return <>
		<div ref={list} aria-label="章节" className="max-h-[min(40dvh,320px)] overflow-y-auto overscroll-contain" onWheel={() => { positioned.current = true }}
			onTouchStart={() => { positioned.current = true }} onScroll={e => setOffset(e.currentTarget.scrollTop)}>
			<div style={{ height: rows.length * rowHeight, position: 'relative' }}>
				{rows.slice(first, first + 14).map(({ entry, branch, depth }, i) =>
					<div key={entry.from} data-active={activeFrom === entry.from || undefined}
						className="absolute inset-x-0 grid grid-cols-[24px_minmax(0,1fr)] items-center rounded hover:bg-brand/5 data-[active]:bg-brand/10"
						style={{ height: rowHeight, top: (first + i) * rowHeight, paddingInlineStart: depth * 12 }}>
						{branch && <button type="button" aria-label={`${folded.has(entry.from) ? '展开' : '折叠'}${entry.title}`} aria-expanded={!folded.has(entry.from)}
							className="text-secondary hover:text-primary grid h-full place-items-center rounded aria-expanded:[&>svg]:rotate-90"
							onClick={() => toggleBranch(entry.from)}>
							<ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />
						</button>}
						<button type="button" aria-current={activeFrom === entry.from ? 'location' : undefined} title={entry.title}
							className="col-start-2 row-start-1 h-full truncate rounded pe-2 text-start text-[13px] aria-[current=location]:font-semibold"
							onClick={() => selectHeading(entry.from)}>
							{entry.title || '无标题'}
						</button>
					</div>)}
			</div>
		</div>
		{!rows.length && <p className="text-secondary py-2">{!done ? '正在读取…' : '暂无标题'}</p>}
	</>
}

const editorModes = [
	{ label: '排版', source: false },
	{ label: '原文', source: true }
]

type StatusProps = {
	progress: React.RefObject<(() => void) | null>
	onBack: () => void
	book?: Book
	anchor?: string
	markdown: Text
	bom?: boolean
	cursorLine: number
	source: boolean
	switchMode: (source: boolean) => void
	getView: () => EditorView | null
}

type Panel = { name: '目录'; view: EditorView } | { name: '文档信息' }

export function MarkdownStatus({ progress, onBack, book, anchor, markdown, bom, cursorLine, source, switchMode, getView }: StatusProps) {
	useReadingProgress(progress, book, getView, anchor)
	const [panel, setPanel] = useState<Panel | null>(null)
	const root = useRef<HTMLElement>(null)
	const trigger = useRef<HTMLButtonElement | null>(null)
	useEffect(() => {
		if (!panel) return
		const dismiss = (e: PointerEvent) => {
			if (!root.current?.contains(e.target as Node)) setPanel(null)
		}
		const escape = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				setPanel(null)
				trigger.current?.focus({ preventScroll: true })
			}
		}
		document.addEventListener('pointerdown', dismiss)
		document.addEventListener('keydown', escape)
		return () => {
			document.removeEventListener('pointerdown', dismiss)
			document.removeEventListener('keydown', escape)
		}
	}, [panel])
	const deferred = useDeferredValue(markdown)
	const { words, characters } = useMemo(() => markdownStatistics(deferred), [deferred])
	const line = cursorLine.toLocaleString('zh-CN')
	const details = (
		<>
			<span title='光标位置 / 总行数'>
				行数 {line}/{markdown.lines.toLocaleString('zh-CN')}
			</span>
			<span>字数 {words.toLocaleString('zh-CN')}</span>
			<span>字符数 {characters.toLocaleString('zh-CN')}</span>
			<span>{bom ? 'UTF-8 BOM' : 'UTF-8'}</span>
		</>
	)
	function toggle(name: Panel['name'], button: HTMLButtonElement) {
		trigger.current = button
		if (panel?.name === name) setPanel(null)
		else if (name === '文档信息') setPanel({ name })
		else {
			const view = getView()
			if (view) setPanel({ name, view })
		}
	}
	return createPortal(
		<footer
			ref={root}
			aria-label='文档统计'
			className='md-status border-border bg-article text-secondary fixed right-0 bottom-0 z-40 flex max-w-full items-center gap-1 rounded-tl-lg border-t border-l px-1 text-xs whitespace-nowrap tabular-nums backdrop-blur-md'>
			{panel && (
				<section
					aria-label={panel.name}
					className='md-status-panel border-border text-primary absolute right-0 bottom-full mb-1 w-[min(16rem,calc(100vw-1rem))] rounded-lg border p-1 text-sm whitespace-normal'>
					{panel.name === '目录' ? (
						<OutlineList view={panel.view} doc={markdown} close={() => setPanel(null)} />
					) : (
						<div className='grid gap-1 px-1 pb-1'>{details}</div>
					)}
				</section>
			)}
			<button type='button' aria-label='回到书架' title='回到书架' className='hover:text-brand grid w-9 shrink-0 place-items-center rounded' onClick={onBack}>
				<Library aria-hidden size={17} />
			</button>
			<button
				type='button'
				aria-label='目录'
				aria-expanded={panel?.name === '目录'}
				title='目录'
				className='aria-expanded:bg-brand/10 aria-expanded:text-brand grid w-9 shrink-0 place-items-center rounded'
				onClick={e => toggle('目录', e.currentTarget)}>
				<ListTree aria-hidden size={17} />
			</button>
			<div role='group' aria-label='编辑模式' className='md-mode' data-source={source}>
				{editorModes.map(mode => (
					<button
						key={mode.label}
						type='button'
						aria-pressed={source === mode.source}
						className='hover:text-primary aria-pressed:text-brand rounded font-medium transition-colors motion-reduce:transition-none'
						onPointerDown={event => event.preventDefault()}
						onClick={() => {
							setPanel(null)
							switchMode(mode.source)
						}}>
						{mode.label}
					</button>
				))}
			</div>
			<div className='hidden items-center gap-2 px-1 min-[900px]:flex'>{details}</div>
			<button
				type='button'
				aria-label='文档信息'
				aria-expanded={panel?.name === '文档信息'}
				className='flex items-center gap-1 px-1.5 min-[900px]:hidden'
				onClick={e => toggle('文档信息', e.currentTarget)}>
				<span className='max-[360px]:hidden'>第 {line} 行</span>
				<Info size={14} />
			</button>
		</footer>,
		document.body
	)
}
