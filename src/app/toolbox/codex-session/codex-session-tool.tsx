'use client'

import { toast } from 'sonner'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, RotateCcw, Trash2 } from 'lucide-react'
import { LocalButton, LocalFileActions } from '@/components/local-file-actions'
import { useLocalFiles } from '@/hooks/use-local-files'
import type { LocalEntry, LocalFile } from '@/lib/local-files/source'
import type { SessionCollectionFilters, SessionSummary } from '@/lib/codex-session/types'
import { CollectionDashboard } from './collection-dashboard'
import { SessionDetail } from './session-detail'
import { SessionImport } from './session-surface'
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
	const backToTimeline = collection.state.status === 'success'

	const access = useLocalFiles('codex-session', async ({ source }, signal) => {
		if (isSessionFile(source)) {
			const file = await source.getFile()
			signal.throwIfAborted()
			collection.clear()
			detail.parse(file)
		} else detail.clear()
		opening.current++
	})
	useEffect(() => setCollectionFilters({}), [access.current?.source])
	// Start the scan after the directory binding is committed, so cache writes see its ID.
	useEffect(() => {
		const workspace = access.current
		if (workspace && !isSessionFile(workspace.source))
			void collection.parse(workspace.source, workspace.savedId === access.saved?.id ? workspace.savedId : undefined)
		return () => { opening.current++ }
	}, [access.current])

	const openSession = async (session: SessionSummary) => {
		const id = ++opening.current
		try {
			const file = await collection.fileFor(session.key)
			if (opening.current !== id || !file) return
			detail.parse(file)
		} catch (error) {
			if (opening.current === id) toast.error(String(error))
		}
	}
	// Keep the resident timeline while a selected file is open.
	const { state, clear } = detail.state.status === 'idle' ? collection : detail
	const close = () => {
		opening.current++
		clear()
	}

	const fileActions = (extra?: ReactNode) => <LocalFileActions access={access} accept='.jsonl,.jsonl.gz,.jsonl.zst,application/x-ndjson'>{extra}</LocalFileActions>
	useEffect(() => {
		if (state.status !== 'error') return
		toast.error(state.message)
		close()
	}, [state])

	let content

	if (state.status !== 'success') {
		content = <SessionImport fileActions={fileActions()} progress={state.status === 'parsing' ? state.progress : undefined} onCancel={close} />
	} else if ('ignoredFiles' in state) {
		content = (
			<CollectionDashboard
				{...state.result}
				ignoredFiles={state.ignoredFiles}
				onSelect={openSession}
				fileActions={fileActions(
					<LocalButton onClick={close} className='hover:border-rose-400/50 hover:text-rose-500'>
						<RotateCcw size={14} /> 清空
					</LocalButton>
				)}
				filters={collectionFilters}
				onFiltersChange={setCollectionFilters}
			/>
		)
	} else {
		content = (
			<SessionDetail
				key={`${state.result.meta.id ?? state.file.name}-${state.file.lastModified}`}
				result={state.result}
				file={state.file}
				original={state.original}
				fileActions={fileActions(
					<LocalButton onClick={close} className={backToTimeline ? 'hover:text-brand' : 'hover:border-rose-400/50 hover:text-rose-500'}>
						{backToTimeline ? <ArrowLeft size={14} /> : <Trash2 size={14} />} {backToTimeline ? '返回时间线' : '清空'}
					</LocalButton>
				)}
			/>
		)
	}

	return <div {...access.dropHandlers}>{content}</div>
}
