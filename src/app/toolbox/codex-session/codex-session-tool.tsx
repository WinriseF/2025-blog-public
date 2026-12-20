'use client'

import { toast } from 'sonner'
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, RotateCcw, Trash2 } from 'lucide-react'
import { LocalButton } from '@/components/local-file-actions'
import { useLocalFiles } from '@/hooks/use-local-files'
import { SessionActions } from './session-actions'
import type { LocalEntry, LocalFile } from '@/lib/local-files/source'
import type { SessionCollectionFilters, SessionSummary } from '@/lib/codex-session/types'
import { CollectionDashboard } from './collection-dashboard'
import { DetailPreview, ConversationPreview } from './detail-preview'
import { SessionDetail } from './session-detail'
import { SessionImport } from './session-surface'
import { sameVersion } from '@/lib/codex-session/collection'
import { isLargeSession } from '@/lib/codex-session/storage'
import { isSessionLog } from '@/lib/codex-session/sdk'
import { useSessionCollection } from './use-session-collection'
import { useSessionParser } from './use-session-parser'

function isSessionFile(source: LocalEntry): source is LocalFile {
	return source.kind === 'file' && isSessionLog(source.name)
}

export function CodexSessionTool() {
	const detail = useSessionParser()
	const [collectionFilters, setCollectionFilters] = useState<SessionCollectionFilters>({})
	const collection = useSessionCollection(collectionFilters)
	const opening = useRef(0)
	const [watching, setWatching] = useState(false)
	const [targetLine, setTargetLine] = useState<number>()
	const [selectedKey, setSelectedKey] = useState<string>()
	const batch = collection.state.status === 'success' ? collection.state : undefined
	const showingTimeline = !!batch && detail.state.status === 'idle'

	const access = useLocalFiles('codex-session', async ({ source }, signal) => {
		const id = ++opening.current
		if (isSessionFile(source)) {
			const file = await source.getFile()
			signal.throwIfAborted()
			if (opening.current !== id) return
			collection.clear()
			setTargetLine(undefined)
			detail.parse(file, { reopen: () => source.getFile() })
		} else {
			detail.clear()
			void collection.parse(source)
		}
	})
	const source = access.current?.source
	const canWatch = source?.kind === 'directory' && !source.reselect && !source.selectedFiles
	useEffect(() => {
		setCollectionFilters(previous => (Object.keys(previous).length ? {} : previous))
		setWatching(false)
		setSelectedKey(undefined)
	}, [source])
	useEffect(
		() => () => {
			opening.current++
		},
		[]
	)
	const refresh = () => {
		if (source && !isSessionFile(source)) void collection.parse(source, { background: true })
	}
	const poll = useEffectEvent(() => {
		if (!document.hidden) refresh()
	})
	useEffect(() => {
		if (!watching || !showingTimeline) return
		const timer = setInterval(() => poll(), 10000)
		return () => clearInterval(timer)
	}, [watching, showingTimeline])

	const openSession = async (session: SessionSummary, line?: number, quick = false) => {
		const id = ++opening.current
		try {
			const file = await collection.fileFor(session.key)
			if (opening.current !== id || !file) return
			const changed = !sameVersion(session.source, file)
			if (changed) {
				toast.info('日志已更新，正在同步时间线')
				refresh()
				if (quick) return
			}
			// Release the optional cross-session search index before a large audit.
			if (!quick && isLargeSession(file.size, session.decodedBytes)) collection.searchClient.dispose()
			setTargetLine(changed ? undefined : line)
			setSelectedKey(session.key)
			detail.parse(file, {
				key: session.key,
				summary: changed ? undefined : session,
				quick,
				reopen: async () => {
					const latest = await collection.fileFor(session.key)
					if (opening.current !== id) return
					if (latest && !sameVersion(file, latest)) {
						setTargetLine(undefined)
						refresh()
					}
					return latest
				}
			})
		} catch (error) {
			if (opening.current === id) toast.error(String(error))
		}
	}
	// Keep the resident timeline while a selected file is open.
	const { state } = detail.state.status === 'idle' ? collection : detail
	const close = () => {
		opening.current++
		if (detail.state.status !== 'idle') detail.clear(!!batch)
		else {
			detail.discard()
			collection.clear()
			setWatching(false)
		}
	}

	function rebuild() {
		if (!source) return
		opening.current++
		detail.discard()
		void collection.parse(source, { force: true })
	}

	const fileActions = (extra?: ReactNode) => (
		<SessionActions access={access} report={batch?.result.cache} importing={!!batch?.importing} rebuild={showingTimeline ? rebuild : undefined}>
			{extra}
		</SessionActions>
	)
	useEffect(() => {
		if (state.status !== 'error') return
		toast.error(state.message)
		close()
	}, [state])

	let content

	if (state.status === 'reading') {
		content = (
			<DetailPreview
				session={state.summary}
				back={close}
				page={state.page}
				reading={{ loading: state.loading, next: detail.nextPage, audit: () => void openSession(state.summary) }}
			/>
		)
	} else if (state.status === 'parsing' && 'summary' in state && state.summary) {
		content = <DetailPreview session={state.summary} progress={state.progress} page={state.page} back={close} />
	} else if (state.status !== 'success') {
		content = (
			<>
				<SessionImport fileActions={fileActions()} progress={state.status === 'parsing' ? state.progress : undefined} onCancel={close} />
				{state.status === 'parsing' && 'page' in state && state.page && <ConversationPreview page={state.page} />}
			</>
		)
	} else if ('ignoredFiles' in state) {
		content = (
			<CollectionDashboard
				{...state.result}
				sourceName={source?.name}
				ignoredFiles={state.ignoredFiles}
				importing={state.importing}
				onSelect={openSession}
				searchClient={collection.searchClient}
				selectedKey={selectedKey}
				fileActions={fileActions(
					<>
						{!state.importing && canWatch && (
							<LocalButton aria-pressed={watching} title='页面可见时每 10 秒检查目录变化，打开详情时暂停' onClick={() => setWatching(!watching)}>
								{watching ? '暂停跟踪' : '自动跟踪'}
							</LocalButton>
						)}
						<LocalButton onClick={close} className='hover:border-rose-400/50 hover:text-rose-500'>
							<RotateCcw size={14} /> {state.importing ? '取消导入' : '清空'}
						</LocalButton>
					</>
				)}
				filters={collectionFilters}
				onFiltersChange={next => {
					setSelectedKey(undefined)
					setCollectionFilters(next)
				}}
			/>
		)
	} else {
		content = (
			<SessionDetail
				key={`${state.result.meta.id ?? state.file.name}-${state.file.lastModified}`}
				result={state.result}
				file={state.file}
				original={state.original}
				targetLine={targetLine}
				fileActions={fileActions(
					<LocalButton onClick={close} className={batch ? 'hover:text-brand' : 'hover:border-rose-400/50 hover:text-rose-500'}>
						{batch ? <ArrowLeft size={14} /> : <Trash2 size={14} />} {batch ? '返回时间线' : '清空'}
					</LocalButton>
				)}
			/>
		)
	}

	return <div {...access.dropHandlers}>{content}</div>
}
