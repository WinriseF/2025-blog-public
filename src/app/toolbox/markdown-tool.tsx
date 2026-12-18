'use client'

import { BlockEdits } from '@winrisef/markdown-editor/block-edit'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { useLayoutEffect, useRef, useState } from 'react'
import { ToolPageShell } from './tool-page-shell'
import { useShelfState } from '@/hooks/use-markdown-shelf'
import { DocumentName } from './markdown/document-name'
import { FolderBrowser } from './markdown/shelf-actions'
import { LibraryPanel, type BookTarget } from './markdown/library-panel'
import { documentId } from '@/lib/markdown-id'
import { beginning, bookForFile, changeBook, findBook, listBooks, matchesBook, memoryOnly, resumePoint, sourceInfo, type Book } from '@/lib/markdown-library'
import { create } from 'zustand'
import { ArrowLeft, Copy, Download, Eraser, RefreshCw, Save } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { toast } from 'sonner'
import dynamic from 'next/dynamic'
import { ActionMenu } from '@/components/ui/action-menu'
import { useLocalDocument, type DocumentLocation, type DocumentSelection } from '@/hooks/use-local-document'
import { downloadBlob } from '@/lib/download-blob'
import {
	backupOnExit,
	clearExitBackup,
	putDraft,
	removeDraft,
	consumeDraft,
	draftSession,
	draftLocation,
	loadDraft,
	parkDraft,
	type DraftSummary,
	type MarkdownDraft
} from '@/lib/markdown-drafts'
import { permission, pickSource, supportsPicker } from '@/lib/local-files/source'
import { markdownBlob, readMarkdown, saveMarkdown, Text, type MarkdownSnapshot, type MarkdownFormat } from '@winrisef/markdown-editor/document'

const MarkdownStatus = dynamic(() => import('./markdown/markdown-status').then(mod => mod.MarkdownStatus), { ssr: false })
const MarkdownEditor = dynamic(() => import('./markdown/markdown-editor'), {
	ssr: false,
	loading: () => (
		<div role='status' className='text-secondary py-16 text-center text-sm'>
			正在排版文档…
		</div>
	)
})

const defaultMarkdown = Text.empty
const defaultName = '未命名.md'

// An exit-only recovery knows the text format but may have no disk snapshot.
type DocumentBase = MarkdownSnapshot | (MarkdownFormat & { doc?: never; source?: never }) | null
function isUnchanged(doc: Text, base: DocumentBase, draftName: string) {
	return base ? !!base.doc && doc.eq(base.doc) : draftName === defaultName && doc.eq(defaultMarkdown)
}

// The tab owns the working copy and its file handle across App Router transitions.
const useBuffer = create(() => ({
	markdown: defaultMarkdown,
	draftName: defaultName,
	book: undefined as Book | undefined,
	downloadName: undefined as string | undefined,
	baseline: null as DocumentBase,
	saving: false,
	dirty: false
}))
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
	const { markdown, baseline, draftName, book } = useBuffer.getState()
	const snapshot = edits.snapshot(markdown)
	const doc = snapshot ?? markdown
	const pending = snapshot === null ? edits.pendingInput() : undefined
	const clean = !pending && isUnchanged(doc, baseline, draftName)
	const selected = locationOnReturn?.selected
	const name = selected?.entry.name ?? draftName
	if (!latest && clean) return
	const previous = latest?.record
	if (
		latest &&
		latest.baseline === baseline &&
		latest.clean === clean &&
		latest.doc.eq(doc) &&
		previous?.name === name &&
		previous.path === selected?.path &&
		previous?.pending?.start === pending?.start &&
		previous?.pending?.source === pending?.source &&
		previous?.pending?.value === pending?.value
	)
		return latest

	const source = selected?.workspace.source
	const record: MarkdownDraft = {
		id: draftSession().id,
		bookId: book?.id,
		time: nextDraftTime(),
		name,
		path: selected?.path,
		sourceId: latest?.baseline === baseline && previous?.sourceId ? previous.sourceId : documentId(),
		file: selected?.entry.handle,
		directory: source?.kind === 'directory' ? source.handle : undefined,
		format: baseline ? { bom: baseline.bom, newline: baseline.newline } : undefined,
		content: markdownBlob(doc, baseline),
		original: baseline?.source,
		pending
	}
	return (latest = { doc, baseline, record, clean })
}

function persistRecovery() {
	return (writing ??= (async () => {
		while (latest && latest !== committed) {
			const point = (inFlight = latest)
			if (point.clean) await removeDraft(point.record.id)
			else await putDraft(point.record)
			committed = point
		}
		clearExitBackup()
	})().finally(() => {
		writing = undefined
		inFlight = undefined
	}))
}

const beforeUnload = (event: BeforeUnloadEvent) => {
	event.preventDefault()
	event.returnValue = ''
}
function updateDocument(markdown: Text, baseline = useBuffer.getState().baseline, draftName = baseline ? defaultName : useBuffer.getState().draftName) {
	const dirty = !isUnchanged(markdown, baseline, draftName)
	if (dirty !== useBuffer.getState().dirty) {
		if (dirty) window.addEventListener('beforeunload', beforeUnload)
		else window.removeEventListener('beforeunload', beforeUnload)
	}
	useBuffer.setState({ markdown, baseline, dirty, draftName })
}

function releaseDocument() {
	latest = committed = undefined
	locationOnReturn = undefined
	useBuffer.setState({ book: undefined, downloadName: undefined })
	updateDocument(defaultMarkdown, null, defaultName)
}

export function MarkdownTool() {
	const shouldReduceMotion = useReducedMotion()
	const { markdown, baseline, saving, dirty, draftName, book: activeBook, downloadName } = useBuffer()
	// Keep the opening position stable when metadata changes during reading.
	const [document, setDocument] = useState<{ id: number; anchor?: string; initialBook?: Book }>({ id: 0 })
	const [cursorLine, setCursorLine] = useState(1)
	const [draftFailed, setDraftFailed] = useState(false)
	const [draftDirty, setDraftDirty] = useState(false)
	const scheduleDraft = useRef<() => void>(() => {})
	const [edits] = useState(
		() =>
			new BlockEdits(changed => {
				setDraftDirty(changed)
				scheduleDraft.current()
			})
	)

	useLayoutEffect(() => {
		if (!draftDirty) return
		const warn = (event: BeforeUnloadEvent) => beforeUnload(event)
		window.addEventListener('beforeunload', warn)
		return () => window.removeEventListener('beforeunload', warn)
	}, [draftDirty])
	// The shelf and CodeMirror both own window scroll. Restore their independent
	// positions after mounting instead of letting history replay the previous height.
	useLayoutEffect(() => {
		const previous = history.scrollRestoration
		history.scrollRestoration = 'manual'
		return () => {
			history.scrollRestoration = previous
		}
	}, [])
	const shelf = useShelfState()
	const progress = useRef<(() => void) | null>(null)
	const reader = useRef(false)
	const leaving = useRef(false)
	const [reading, setReading] = useState(false)
	const [closing, setClosing] = useState(false)
	const guard = async (action: () => Promise<void>, replacesDocument = true) => {
		if (saving || leaving.current || !(await edits.flush())) return
		const unsaved = useBuffer.getState().dirty || latest?.record.pending
		if (replacesDocument && unsaved && !window.confirm('当前 Markdown 有未保存的修改，是否放弃后继续？')) return
		await action()
	}
	const showReader = (book?: Book, anchor?: string) => {
		if (!reader.current) {
			shelf.scroll.current = window.scrollY
			history.pushState({ markdownReader: true }, '', window.location.href)
		}
		reader.current = true
		useBuffer.setState({ book, downloadName: undefined })
		setReading(true)
		setDocument(previous => ({ id: previous.id + 1, anchor, initialBook: book }))
	}
	useLayoutEffect(() => {
		if (reading) window.scrollTo({ top: 0, behavior: 'instant' })
	}, [reading, document.id])
	async function readFile(file: File, selection: DocumentSelection, signal: AbortSignal, anchor?: string, target?: BookTarget) {
		progress.current?.()
		const snapshot = await readMarkdown(file, signal)
		signal.throwIfAborted()
		const old = target?.book ?? (await findBook(await listBooks(), selection, file))
		signal.throwIfAborted()
		const resume = !target?.start && !anchor ? old : undefined
		const point = resume ? resumePoint(resume, file, snapshot.doc.length) : beginning
		if (resume && (resume.size !== file.size || resume.modified !== file.lastModified)) {
			toast.info(point === beginning ? '文件变化较大，已从头打开' : '文件有变化，已按阅读进度定位')
		}
		const book = bookForFile(selection, file, old, point)
		await changeBook(book.id, book)
		signal.throwIfAborted()
		updateDocument(snapshot.doc, snapshot)
		showReader(book, anchor)
	}
	const local = useLocalDocument(readFile, shelf.addFiles, reading, guard, locationOnReturn)
	const { access, selected } = local
	const fileName = selected?.entry.name ?? draftName
	const displayName = activeBook?.alias ?? downloadName ?? fileName
	const nameMode = !selected ? 'draft' : local.canRename ? 'file' : 'alias'
	function rename(name: string) {
		if (nameMode === 'draft') {
			updateDocument(useBuffer.getState().markdown, null, name)
		} else if (nameMode === 'file') {
			void local.rename(name)
		} else if (activeBook) {
			const alias = name === fileName ? undefined : name
			const book = { ...activeBook, alias }
			useBuffer.setState({ book })
			void changeBook(book.id, { alias }).then(saved => {
				if (useBuffer.getState().book !== book) return
				if (!saved || memoryOnly()) toast.warning('名称仅在当前会话有效，原文件未改名')
				else toast.info('已更新书架和下载名称，原文件未改名')
			})
		} else {
			useBuffer.setState({ downloadName: name })
			toast.info('仅更新本次下载名称，原文件未改名')
		}
	}
	const handle = selected?.entry.handle
	useLayoutEffect(() => {
		const previous = locationOnReturn?.selected
		locationOnReturn = { selected, current: access.current }
		if (selected?.entry.handle && previous?.entry.handle === selected.entry.handle && previous.path !== selected.path) {
			const activeBook = useBuffer.getState().book
			if (activeBook) {
				const patch = { ...sourceInfo(selected), alias: undefined }
				useBuffer.setState({ book: { ...activeBook, ...patch }, downloadName: undefined })
				void changeBook(activeBook.id, patch)
			}
			scheduleDraft.current()
		}
	}, [selected, access.current])
	useLayoutEffect(() => {
		let mounted = true,
			timer: ReturnType<typeof setTimeout> | undefined,
			warned = false
		const failed = () => {
			if (mounted) setDraftFailed(true)
			if (!warned) toast.warning('浏览器无法保存恢复草稿，请及时保存或下载文档')
			warned = true
		}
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
					backupOnExit(
						{
							id,
							time,
							sourceId,
							name,
							path,
							pending,
							bookId: point.record.bookId,
							deleted: point.clean,
							bom: point.baseline?.bom ?? false,
							newline: point.baseline?.newline ?? '\n'
						},
						point.clean ? '' : point.doc.toString(),
						base && { time: base.record.time, text: base.doc.toString() }
					)
				} catch {
					failed()
				}
			}
			void persistRecovery()
				.then(() => {
					if (mounted) setDraftFailed(false)
				})
				.catch(failed)
		}
		scheduleDraft.current = () => {
			timer ??= setTimeout(checkpoint, 350)
		}
		const unsubscribe = useBuffer.subscribe((next, prev) => {
			if (next.markdown !== prev.markdown || next.baseline !== prev.baseline || next.draftName !== prev.draftName) {
				if (!next.dirty) checkpoint()
				else scheduleDraft.current()
			}
		})
		const onExit = () => checkpoint(true)
		const hidden = () => {
			if (window.document.visibilityState === 'hidden') onExit()
		}
		window.document.addEventListener('visibilitychange', hidden)
		window.addEventListener('pagehide', onExit)
		return () => {
			mounted = false
			if (timer !== undefined) checkpoint()
			// A clean document can be released when navigating to another tool.
			unsubscribe()
			if (reader.current && !useBuffer.getState().dirty && !latest?.record.pending && !writing && !useBuffer.getState().saving) {
				releaseDocument()
			}
			scheduleDraft.current = () => {}
			window.removeEventListener('pagehide', onExit)
			window.document.removeEventListener('visibilitychange', hidden)
		}
	}, [edits])
	const restoreDraft = (item: DraftSummary, book?: Book) =>
		local.access.run(signal =>
			guard(async () => {
				const draft = await loadDraft(item)
				const [content, original] = await Promise.all([readMarkdown(draft.content, signal), draft.original ? readMarkdown(draft.original, signal) : null])
				signal.throwIfAborted()
				// Claim a private working copy before retiring the saved recovery point.
				if (writing) await writing
				const record = { ...draft, id: draftSession().id, time: nextDraftTime() }
				await consumeDraft(draft, record)
				// Successful recovery owns the buffer even if storage cleanup fails.
				try {
					clearExitBackup()
				} catch {
					setDraftFailed(true)
				}
				const base = original ? { ...original, ...draft.format } : draft.path ? (draft.format ?? { bom: content.bom, newline: content.newline }) : null
				latest = committed = { doc: content.doc, baseline: base, record, clean: false }
				edits.restore(record.pending)
				setDraftDirty(!!record.pending)
				locationOnReturn = draftLocation(draft)
				local.restoreLocation(locationOnReturn)
				updateDocument(content.doc, base, base ? defaultName : draft.name)
				showReader(book)
				if (book) await changeBook(book.id, { opened: Date.now() })
			})
		)
	// Take the snapshot after composition and pending block edits have committed.
	const currentDocument = async () => ((await edits.flush()) ? useBuffer.getState() : null)
	const reconnect = () =>
		access.run(async signal => {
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
			if ((await permission(handle, 'readwrite', true)) !== 'granted') throw new Error('未获得写入权限')
			const snapshot = await saveMarkdown(handle, markdown, baseline)
			if (!snapshot) throw new Error('文件已被其他程序修改，请先下载当前内容，再刷新文件。')
			updateDocument(useBuffer.getState().markdown, snapshot)
			if (activeBook) {
				const id = activeBook.id
				void handle
					.getFile()
					.then(file => changeBook(id, { size: file.size, modified: file.lastModified }))
					.catch(() => {})
			}
			toast.success('已保存到原文件')
		} catch (error) {
			toast.error(error instanceof Error ? error.message : '文件保存失败')
		} finally {
			useBuffer.setState({ saving: false })
		}
	}
	const download = async () => {
		const current = await currentDocument()
		if (current) downloadBlob(markdownBlob(current.markdown, current.baseline), displayName)
	}
	useLayoutEffect(() => {
		if (!reader.current) return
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
		} catch {
			toast.error('无效的笔记路径')
		}
	}
	const copyMarkdown = async () => {
		const current = await currentDocument()
		if (current) await copyToClipboard(current.markdown.toString(), 'Markdown 已复制')
	}

	function resetEditor() {
		releaseDocument()
		local.restoreLocation({ current: null, selected: null })
		setDraftDirty(false)
	}

	const leave = async (popped: boolean) => {
		if (!reader.current || leaving.current) return
		leaving.current = true
		setClosing(true)
		try {
			if (useBuffer.getState().saving || access.busy || !(await edits.flush())) {
				toast.info('请等待当前操作完成后再返回书架')
				return
			}
			progress.current?.()
			const point = captureRecovery(edits)
			try {
				if (point || writing) await persistRecovery()
				if (point && !point.clean) {
					await parkDraft(point.record)
					toast.success('草稿已保留在书架中')
				}
			} catch {
				if (!window.confirm('无法保存草稿。确定放弃当前修改并返回书架？选择取消可继续编辑或下载文档。')) return
			}
			const item = useBuffer.getState().book ?? point?.record
			if (item && !matchesBook(item, shelf.query)) shelf.resetSearch()
			resetEditor()
			reader.current = false
			shelf.clearBooks()
			setReading(false)
			if (!popped && history.state?.markdownReader) history.back()
		} catch {
			toast.error('草稿尚未保存，请先保存原文件或下载文档')
		} finally {
			if (popped && reader.current) history.pushState({ markdownReader: true }, '', window.location.href)
			leaving.current = false
			setClosing(false)
		}
	}
	useLayoutEffect(() => {
		if (!reading) return
		const back = () => {
			if (window.location.pathname.endsWith('/toolbox/markdown') && !history.state?.markdownReader) void leave(true)
		}
		window.addEventListener('popstate', back)
		return () => window.removeEventListener('popstate', back)
	})

	if (!reading) {
		const record = latest && !latest.clean && (dirty || latest.record.pending) ? latest.record : undefined
		const currentDraft = record && {
			record,
			open() {
				edits.restore(record.pending)
				setDraftDirty(!!record.pending)
				showReader(activeBook)
			},
			async discard() {
				if (writing) await writing
				clearExitBackup()
				await removeDraft(record.id)
				resetEditor()
			}
		}
		return (
			<LibraryPanel
				local={local}
				state={shelf}
				restoreDraft={restoreDraft}
				currentDraft={currentDraft}
				onNew={() =>
					void guard(async () => {
						local.restoreLocation({ selected: null, current: null })
						updateDocument(defaultMarkdown, null, defaultName)
						showReader()
					})
				}
				onOpen={async (selection, target, signal) =>
					guard(async () => {
						const file = await selection.entry.getFile()
						signal.throwIfAborted()
						await readFile(file, selection, signal, undefined, target)
						local.restoreLocation({ selected: selection, current: selection.workspace })
					})
				}
			/>
		)
	}
	return (
		<ToolPageShell mobileFlush>
			<motion.div
				initial={shouldReduceMotion ? false : { opacity: 0, y: 10 }}
				animate={{ opacity: 1, y: 0 }}
				transition={{ duration: 0.16 }}
				onDragOver={access.dropHandlers.onDragOver}
				onDropCapture={event => {
					if (event.dataTransfer.types.includes('Files')) {
						event.stopPropagation()
						access.dropHandlers.onDrop(event)
					}
				}}
				className='min-w-0 max-sm:px-4'>
				<header className='mb-4 flex items-center justify-between gap-1'>
					<div className='flex min-w-0 flex-1 items-center gap-1 sm:gap-2'>
						<button
							type='button'
							aria-label='返回书架'
							title='返回书架'
							onClick={() => void leave(false)}
							disabled={access.busy || saving}
							className='text-secondary hover:text-brand -ml-2 grid size-10 shrink-0 place-items-center rounded-full transition-colors'>
							<ArrowLeft size={20} aria-hidden />
						</button>
						<DocumentName key={document.id} name={displayName} mode={nameMode} disabled={saving || access.busy || closing} onRename={rename} />
						{baseline && !baseline.doc && (
							<span className='text-secondary text-xs'>
								{supportsPicker('file') ? (
									<button type='button' className='text-brand' disabled={saving || access.busy} onClick={reconnect}>
										重新关联原文件
									</button>
								) : (
									'可下载恢复的文档'
								)}
							</span>
						)}
						{draftFailed && (
							<span role='alert' className='text-xs'>
								最新修改尚未备份，请保存或下载
							</span>
						)}
						{(dirty || draftDirty) && <span className='text-secondary shrink-0 text-xs'>未保存</span>}
					</div>
					<div className='text-secondary flex shrink-0 items-center gap-1'>
						<FolderBrowser local={local} />
						<ActionMenu
							ariaLabel='更多操作'
							className='hover:text-brand aria-expanded:text-brand rounded-full'
							actions={[
								...(handle
									? [{ label: saving ? '保存中…' : '保存原文件', icon: Save, disabled: !(dirty || draftDirty) || saving || access.busy, onSelect: save }]
									: []),
								...(access.current && !access.current.source.reselect
									? [{ label: '刷新', icon: RefreshCw, disabled: access.busy, onSelect: local.refresh }]
									: []),

								{ label: '复制', icon: Copy, onSelect: copyMarkdown },
								{ label: '下载', icon: Download, onSelect: download },
								{
									label: '清空',
									icon: Eraser,
									disabled: saving || access.busy,
									onSelect: async () => {
										if (await edits.flush()) updateDocument(Text.empty)
									}
								}
							]}
						/>
					</div>
				</header>

				<MarkdownEditor
					edits={edits}
					key={document.id}
					onOpenFile={openNote}
					initialAnchor={document.anchor}
					local={selected ? { source: selected.workspace.source, path: selected.path } : undefined}
					value={markdown}
					onChange={updateDocument}
					onCursorLineChange={setCursorLine}
					readOnly={closing || saving || access.busy}
					renderStatus={(source, switchMode, getView) => (
						<MarkdownStatus
							progress={progress}
							onBack={() => void leave(false)}
							book={document.initialBook}
							anchor={document.anchor}
							getView={getView}
							cursorLine={cursorLine}
							markdown={markdown}
							bom={baseline?.bom}
							source={source}
							switchMode={switchMode}
						/>
					)}
				/>
			</motion.div>
		</ToolPageShell>
	)
}
