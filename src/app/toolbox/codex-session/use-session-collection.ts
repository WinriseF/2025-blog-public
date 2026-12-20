'use client'

import { toast } from 'sonner'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ImportProgress, ParserWorkerResponse, SessionBatchResult, SessionCollectionFilters, ParserWorkerRequest } from '@/lib/codex-session/types'
import type { LocalEntry, LocalFile } from '@/lib/local-files/source'
import { SearchClient } from './search-client'
import { unchangedSelection } from '@/lib/codex-session/collection'
import { scanSessions } from '@/lib/codex-session/scan-sessions'

type CollectionState =
	| { status: 'idle' }
	| { status: 'parsing'; progress: ImportProgress }
	| { status: 'success'; result: SessionBatchResult; ignoredFiles: number; importing?: number }
	| { status: 'error'; message: string }

// A directory and its Worker have the same lifetime. Replacing the selection
// or forcing a rebuild invalidates all of its files, queries and pending reads.
type Directory = {
	source: LocalEntry
	controller: AbortController
	worker?: Worker
	files: Map<string, LocalFile>
	refreshing: boolean
	query: number
	requested?: SessionCollectionFilters
}

export function useSessionCollection(filters: SessionCollectionFilters) {
	const active = useRef<Directory | null>(null)
	const fileFor = useCallback(async (key: string) => active.current?.files.get(key)?.getFile(), [])
	const [searchClient] = useState(() => new SearchClient(fileFor))
	const [state, setState] = useState<CollectionState>({ status: 'idle' })
	const latest = useRef(filters)
	latest.current = filters

	const stop = useCallback(() => {
		active.current?.controller.abort()
		active.current?.worker?.terminate()
		active.current = null
		searchClient.dispose()
	}, [searchClient])

	function syncFilters(directory: Directory) {
		if (directory.requested === latest.current) return
		directory.requested = latest.current
		directory.worker?.postMessage({ type: 'query', id: ++directory.query, filters: latest.current } satisfies ParserWorkerRequest)
	}

	useEffect(() => stop, [stop])
	useEffect(() => {
		const directory = active.current
		if (directory && state.status === 'success' && (!directory.refreshing || state.importing)) syncFilters(directory)
	}, [filters, state.status])

	async function parse(source: LocalEntry, { background = false, force = false } = {}) {
		const previous = active.current
		const reuse = !force && previous?.source === source && !previous.refreshing && state.status === 'success'
		if (background && !reuse) return
		if (!reuse) stop()
		const directory: Directory = reuse ? previous : { source, controller: new AbortController(), files: new Map(), query: 0, refreshing: false }
		directory.refreshing = true
		active.current = directory
		const { signal } = directory.controller
		const scanning: ImportProgress = {
			completedFiles: 0,
			totalFiles: 0,
			currentName: '正在扫描目录…',
			bytesRead: 0,
			totalBytes: 0,
			records: 0,
			scanning: true
		}
		const report = (progress: ImportProgress) => {
			if (!background && !signal.aborted && !(reuse && progress.scanning)) setState({ status: 'parsing', progress })
		}
		report(scanning)
		function fail(message: string) {
			if (signal.aborted) return
			stop()
			setState({ status: 'error', message })
		}
		try {
			const { files, sources, failures, ignoredFiles } = await scanSessions(source, signal, count => {
				// Overlap module loading with the rest of the scan, but do not fetch
				// the SDK for a directory that contains no logs.
				if (!directory.worker) {
					const worker = new Worker(new URL('../../../lib/codex-session/parser.worker.ts', import.meta.url), { type: 'module' })
					directory.worker = worker
					worker.onerror = event => fail(event.message || '解析 Worker 启动失败')
					worker.postMessage({ type: 'prepare' } satisfies ParserWorkerRequest)
				}
				report({ ...scanning, totalFiles: count })
			})
			if (signal.aborted) return
			const totalFiles = sources.length + failures.length
			if (!totalFiles) {
				if (!ignoredFiles) return fail('未读到任何文件。文件夹可能为空，或浏览器限制了访问。请直接拖入 sessions 文件夹。')
				return fail(`已扫描 ${ignoredFiles} 个文件，未发现支持的日志格式。请拖入 sessions 文件夹或其中的日期文件夹。`)
			}
			directory.files = files
			if (
				background &&
				state.status === 'success' &&
				!failures.length &&
				!state.result.failures.length &&
				state.ignoredFiles === ignoredFiles &&
				unchangedSelection(new Map(state.result.sessions.map(s => [s.key, s])), sources)
			) {
				directory.refreshing = false
				return syncFilters(directory)
			}
			const worker = directory.worker
			if (!worker) return fail('解析 Worker 未就绪')
			directory.query = 0
			let showingPreview = false
			report({
				completedFiles: failures.length,
				totalFiles,
				currentName: sources[0]?.key ?? '正在载入摘要…',
				bytesRead: 0,
				totalBytes: sources.reduce((total, item) => total + item.file.size, 0),
				records: 0
			})
			worker.onmessage = async ({ data: response }: MessageEvent<ParserWorkerResponse>) => {
				if (signal.aborted) return
				if (response.type === 'reread') {
					// Drag-and-drop entry readers live on this page and cannot be cloned to a Worker.
					const { reply, key } = response
					const file = await fileFor(key).catch(() => undefined)
					reply.postMessage(signal.aborted ? undefined : file)
					reply.close()
					return
				}
				if (response.type === 'batch-progress' && !showingPreview)
					report({ ...response, completedFiles: failures.length + response.completedFiles, totalFiles })
				else if (response.type === 'batch-preview' && response.id === directory.query) {
					if (!showingPreview) directory.requested = filters
					showingPreview = true
					setState({ status: 'success', result: { ...response.result, failures }, ignoredFiles, importing: totalFiles })
				} else if (response.type === 'batch-success') {
					directory.refreshing = false
					directory.requested = showingPreview ? undefined : filters
					syncFilters(directory)
					searchClient.prune(response.result.sessions)
					const failed = [...failures, ...response.result.failures]
					if (failed.length) {
						const message = `${failed.length} 个文件导入失败，可在导入明细中查看原因。`
						if (response.result.sessions.length) toast.warning(message)
						else toast.error(message)
					}
					setState({ status: 'success', result: { ...response.result, failures: failed }, ignoredFiles })
				} else if (response.type === 'view' && response.id === directory.query) {
					setState(prev => (prev.status === 'success' ? { ...prev, result: { ...prev.result, view: response.view } } : prev))
				} else if (response.type === 'error') fail(response.message)
			}
			worker.onmessageerror = () => fail('无法读取目录分析结果')
			worker.onerror = event => fail(`解析 Worker 运行失败：${event.message || '未知错误'}`)
			worker.postMessage({ type: 'parse-batch', sources, force, filters } satisfies ParserWorkerRequest)
		} catch (error) {
			fail(error instanceof Error ? error.message : '目录读取失败')
		}
	}

	function clear() {
		stop()
		setState({ status: 'idle' })
	}

	return { state, parse, clear, fileFor, searchClient }
}
