'use client'

import { useEffect, useRef, useState } from 'react'
import { LocalFileActions } from '@/components/local-file-actions'
import { useLocalFiles } from '@/hooks/use-local-files'
import type { SessionCollectionFilters, SessionSummary } from '@/lib/codex-session/types'
import { CollectionDashboard } from './collection-dashboard'
import { SessionDetail } from './session-detail'
import { SessionImport } from './session-surface'
import { useSessionCollection } from './use-session-collection'
import { useSessionParser } from './use-session-parser'

type ToolMode = 'import' | 'collection' | 'detail'

export function CodexSessionTool() {
	const detail = useSessionParser()
	const collection = useSessionCollection()
	const access = useLocalFiles('codex-session')
	const [mode, setMode] = useState<ToolMode>('import')
	const [collectionFilters, setCollectionFilters] = useState<SessionCollectionFilters>({})
	const opening = useRef(0)
	const backToTimeline = collection.state.status === 'success'

	useEffect(() => setCollectionFilters({}), [access.current?.source])
	useEffect(() => {
		const workspace = access.current
		if (!workspace) return
		const id = ++opening.current
		const source = workspace.source
		detail.clear()
		if (source.kind === 'file' && /\.jsonl$/i.test(source.name)) {
			collection.clear()
			setMode('detail')
			void source
				.getFile()
				.then(file => {
					if (opening.current === id) detail.parse(file)
				})
				.catch(error => {
					if (opening.current === id) access.setError(String(error))
				})
		} else {
			setMode('collection')
			void collection.parse(source, workspace.savedId === access.saved?.id ? workspace.savedId : undefined)
		}
		return () => {
			opening.current++
		}
	}, [access.current])

	const openSession = async (session: SessionSummary) => {
		const id = ++opening.current
		try {
			const file = await collection.fileFor(session.key)
			if (opening.current !== id || !file) return
			setMode('detail')
			detail.parse(file)
		} catch (error) {
			if (opening.current === id) access.setError(String(error))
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

	const actions = <LocalFileActions access={access} accept='.jsonl,application/x-ndjson' />
	const state = mode === 'detail' ? detail.state : collection.state
	let content

	if (mode === 'collection' && collection.state.status === 'success') {
		content = (
			<CollectionDashboard
				sessions={collection.state.result.sessions}
				failures={collection.state.result.failures}
				ignoredFiles={collection.state.ignoredFiles}
				onSelect={session => void openSession(session)}
				onClear={clearCollection}
				fileActions={actions}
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
				onExit={leaveDetail}
				fileActions={actions}
				backToTimeline={backToTimeline}
			/>
		)
	} else {
		const progress =
			state.status === 'parsing'
				? 'progress' in state
					? state.progress
					: { currentName: state.file.name, bytesRead: state.bytesRead, totalBytes: state.file.size, records: state.records }
				: undefined
		content = (
			<SessionImport
				fileActions={actions}
				progress={progress}
				error={state.status === 'error' ? state.message : undefined}
				onCancel={mode === 'detail' ? leaveDetail : state.status !== 'idle' ? clearCollection : undefined}
			/>
		)
	}

	return <div {...access.dropHandlers()}>{content}</div>
}
