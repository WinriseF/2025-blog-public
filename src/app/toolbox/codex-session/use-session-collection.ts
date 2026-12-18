'use client'

import { toast } from 'sonner'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
	ImportProgress,
	ParserWorkerResponse,
	SessionBatchResult,
	SessionBatchSource,
	SessionCollectionFilters,
	ParserWorkerRequest
} from '@/lib/codex-session/types'
import { walkFiles, mapLimited, yieldToPage, type LocalEntry, type LocalFile } from '@/lib/local-files/source'
import { isSessionLog } from '@/lib/codex-session/sdk'

type CollectionState =
	| { status: 'idle' }
	| { status: 'parsing'; progress: ImportProgress }
	| { status: 'success'; result: SessionBatchResult; ignoredFiles: number }
	| { status: 'error'; message: string }

export function useSessionCollection(filters: SessionCollectionFilters) {
	const resident = useRef<Worker | null>(null)
	const query = useRef(0)
	const [state, setState] = useState<CollectionState>({ status: 'idle' })
	const operation = useRef<AbortController | null>(null)
	const filesRef = useRef(new Map<string, LocalFile>())

	const stop = useCallback(() => {
		operation.current?.abort()
		operation.current = null
		resident.current = null
		filesRef.current.clear()
		query.current = 0
	}, [])

	useEffect(() => stop, [stop])
	useEffect(() => {
		// Batch completion already includes the unfiltered view.
		if (state.status !== 'success' || (query.current === 0 && !Object.keys(filters).length)) return
		resident.current?.postMessage({ type: 'query', id: ++query.current, filters } satisfies ParserWorkerRequest)
	}, [filters, state.status])

	async function parse(source: LocalEntry, cacheId?: string) {
		stop()
		const controller = new AbortController()
		operation.current = controller
		const signal = controller.signal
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
			if (!signal.aborted) setState({ status: 'parsing', progress })
		}
		report(scanning)
		function fail(message: string) {
			if (signal.aborted) return
			stop()
			setState({ status: 'error', message })
		}
		try {
			const sources: SessionBatchSource[] = []
			const failures: SessionBatchResult['failures'] = []
			let ignoredFiles = 0
			const batch: { path: string; file: LocalFile }[] = []
			async function flush() {
				await mapLimited(batch, async ({ path, file }) => {
					if (signal.aborted) return
					try {
						const snapshot = await file.getFile()
						if (signal.aborted) return
						filesRef.current.set(path, file)
						sources.push({ key: path, file: snapshot, handle: file.handle })
					} catch (error) {
						failures.push({ key: path, message: error instanceof Error ? error.message : '文件读取失败' })
					}
				})
				batch.length = 0
				report({ ...scanning, totalFiles: sources.length + failures.length })
				await yieldToPage()
			}
			for await (const entry of walkFiles(source, signal)) {
				if (!isSessionLog(entry.file.name)) {
					ignoredFiles++
					continue
				}
				batch.push(entry)
				if (batch.length === 64) await flush()
			}
			if (batch.length) await flush()
			if (signal.aborted) return
			const totalFiles = sources.length + failures.length
			if (!totalFiles) {
				if (!ignoredFiles) return fail('未读到任何文件。文件夹可能为空，或浏览器限制了访问。请直接拖入 sessions 文件夹。')
				return fail(`已扫描 ${ignoredFiles} 个文件，未发现支持的日志格式。请拖入 sessions 文件夹或其中的日期文件夹。`)
			}
			const worker = new Worker(new URL('../../../lib/codex-session/parser.worker.ts', import.meta.url), { type: 'module' })
			resident.current = worker
			signal.addEventListener('abort', () => worker.terminate(), { once: true })
			report({
				completedFiles: failures.length,
				totalFiles,
				currentName: sources[0]?.key ?? '正在载入摘要…',
				bytesRead: 0,
				totalBytes: sources.reduce((total, item) => total + item.file.size, 0),
				records: 0
			})
			worker.onmessage = (event: MessageEvent<ParserWorkerResponse>) => {
				const response = event.data
				if (signal.aborted) return
				if (response.type === 'batch-progress') report({ ...response, completedFiles: failures.length + response.completedFiles, totalFiles })
				else if (response.type === 'batch-success') {
					const failed = [...failures, ...response.result.failures]
					if (failed.length) {
						const message = `${failed.length} 个文件导入失败，可在导入明细中查看原因。`
						if (response.result.sessions.length) toast.warning(message)
						else toast.error(message)
					}
					setState({ status: 'success', result: { ...response.result, failures: failed }, ignoredFiles })
				} else if (response.type === 'view' && response.id === query.current) {
					setState(prev => (prev.status === 'success' ? { ...prev, result: { ...prev.result, view: response.view } } : prev))
				} else if (response.type === 'error') fail(response.message)
			}
			worker.onmessageerror = () => fail('无法读取目录分析结果')
			worker.onerror = event => fail(`解析 Worker 运行失败：${event.message || '未知错误'}`)
			// Each job owns a fresh worker; aborting the job ignores all of its later messages.
			worker.postMessage({ type: 'parse-batch', sources, cacheId } satisfies ParserWorkerRequest)
		} catch (error) {
			fail(error instanceof Error ? error.message : '目录读取失败')
		}
	}

	function clear() {
		stop()
		setState({ status: 'idle' })
	}
	const fileFor = (key: string) => filesRef.current.get(key)?.getFile()

	return { state, parse, clear, fileFor }
}
