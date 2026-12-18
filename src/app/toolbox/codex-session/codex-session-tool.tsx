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

type ToolMode = 'import' | 'collection' | 'detail'

function isSessionFile(source: LocalEntry): source is LocalFile {
	return source.kind === 'file' && isSessionLog(source.name)
}

export function CodexSessionTool() {
	const detail = useSessionParser()
	const [mode, setMode] = useState<ToolMode>('import')
	const [collectionFilters, setCollectionFilters] = useState<SessionCollectionFilters>({})
	const collection = useSessionCollection(collectionFilters)
	const opening = useRef(0)
	const backToTimeline = collection.state.status === 'success'

	const access = useLocalFiles('codex-session', async ({ source }, signal) => {
		if (isSessionFile(source)) {
			const file = await source.getFile()
			signal.throwIfAborted()
			collection.clear()
			setMode('detail')
			detail.parse(file)
		} else {
			detail.clear()
			setMode('collection')
		}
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
			setMode('detail')
			detail.parse(file)
		} catch (error) {
			if (opening.current === id) toast.error(String(error))
		}
	}
	const leaveDetail = () => {
		opening.current++
		detail.clear()
		setMode(backToTimeline ? 'collection' : 'import')
	}
	const clearCollection = () => {
		opening.current++
		collection.clear()
		setMode('import')
	}

	const fileActions = (extra?: ReactNode) => <LocalFileActions access={access} accept='.jsonl,.jsonl.gz,.jsonl.zst,application/x-ndjson'>{extra}</LocalFileActions>
	const state = mode === 'detail' ? detail.state : collection.state
	let content

	if (mode === 'collection' && collection.state.status === 'success') {
		content = (
			<CollectionDashboard
				view={collection.state.result.view}
				sessions={collection.state.result.sessions}
				failures={collection.state.result.failures}
				ignoredFiles={collection.state.ignoredFiles}
				onSelect={session => void openSession(session)}
				fileActions={fileActions(
					<LocalButton onClick={clearCollection} className='hover:border-rose-400/50 hover:text-rose-500'>
						<RotateCcw size={14} /> 清空
					</LocalButton>
				)}
				filters={collectionFilters}
				onFiltersChange={setCollectionFilters}
			/>
		)
	} else if (mode === 'detail' && detail.state.status === 'success') {
		content = (
			<SessionDetail
				key={`${detail.state.result.meta.id ?? detail.state.file.name}-${detail.state.file.lastModified}`}
				result={detail.state.result}
				file={detail.state.file}
				fileActions={fileActions(
					<LocalButton onClick={leaveDetail} className={backToTimeline ? 'hover:text-brand' : 'hover:border-rose-400/50 hover:text-rose-500'}>
						{backToTimeline ? <ArrowLeft size={14} /> : <Trash2 size={14} />} {backToTimeline ? '返回时间线' : '清空'}
					</LocalButton>
				)}
			/>
		)
	} else {
		const progress =
			state.status === 'parsing'
				? 'progress' in state
					? state.progress
					: { currentName: state.file.name, bytesRead: state.bytesRead, totalBytes: state.file.size, decoded: /\.(gz|zst)$/i.test(state.file.name) ? state.bytesRead : undefined }
				: undefined
		content = (
			<SessionImport
				fileActions={fileActions()}
				progress={progress}
				error={state.status === 'error' ? state.message : undefined}
				onCancel={mode === 'detail' ? leaveDetail : state.status !== 'idle' ? clearCollection : undefined}
			/>
		)
	}

	return <div {...access.dropHandlers}>{content}</div>
}
