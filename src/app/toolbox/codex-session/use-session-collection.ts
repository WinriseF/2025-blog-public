'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ParserWorkerResponse, SessionBatchResult, SessionBatchSource, SessionSummary } from '@/lib/codex-session/types'
import { walkFiles, mapLimited, yieldToPage, type LocalEntry, type LocalFile } from '@/lib/local-files/source'
import { loadSummaries, saveSummaries } from '@/lib/local-files/storage'

export type CollectionProgress = {
	completedFiles: number
	totalFiles: number
	currentName: string
	bytesRead: number
	totalBytes: number
	records: number
	scanning?: boolean
	reusedFiles?: number
}

type CollectionState =
	| { status: 'idle' }
	| { status: 'parsing'; progress: CollectionProgress }
	| { status: 'success'; result: SessionBatchResult; ignoredFiles: number }
	| { status: 'error'; message: string }

export function useSessionCollection() {
	const [state, setState] = useState<CollectionState>({ status: 'idle' })
	const operation = useRef<AbortController | null>(null)
	const filesRef = useRef(new Map<string, LocalFile>())

	const stop = useCallback(() => {
		operation.current?.abort()
		operation.current = null
	}, [])

	useEffect(() => stop, [stop])

	async function parse(source: LocalEntry, cacheId?: string) {
		stop()
		const controller = new AbortController()
		operation.current = controller
		const signal = controller.signal
		filesRef.current.clear()
		const scanning: CollectionProgress = {
			completedFiles: 0,
			totalFiles: 0,
			currentName: '正在扫描目录…',
			bytesRead: 0,
			totalBytes: 0,
			records: 0,
			scanning: true
		}
		const report = (progress: CollectionProgress) => {
			if (!signal.aborted) setState({ status: 'parsing', progress })
		}
		report(scanning)
		function fail(message: string) {
			if (signal.aborted) return
			stop()
			setState({ status: 'error', message })
		}
		try {
			const cached = cacheId ? await loadSummaries(cacheId).catch(() => undefined) : undefined
			const reused: SessionSummary[] = []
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
						const summary = cached?.get(path)
						if (summary && summary.source.size === snapshot.size && summary.source.lastModified === snapshot.lastModified) reused.push(summary)
						else sources.push({ key: path, file: snapshot, relativePath: path })
					} catch (error) {
						failures.push({ key: path, name: file.name, relativePath: path, message: error instanceof Error ? error.message : '文件读取失败' })
					}
				})
				batch.length = 0
				report({ ...scanning, totalFiles: filesRef.current.size + failures.length, reusedFiles: reused.length })
				await yieldToPage()
			}
			for await (const entry of walkFiles(source, signal)) {
				if (!/\.jsonl(\.gz)?$/i.test(entry.file.name)) {
					ignoredFiles++
					continue
				}
				batch.push(entry)
				if (batch.length === 64) await flush()
			}
			if (batch.length) await flush()
			if (signal.aborted) return
			const totalFiles = reused.length + sources.length + failures.length
			const finish = (result: SessionBatchResult) => {
				if (signal.aborted) return
				const sessions = [...reused, ...result.sessions]
				if (cacheId) void saveSummaries(cacheId, new Set(sessions.map(session => session.key)), result.sessions).catch(() => {})
				setState(
					totalFiles
						? { status: 'success', result: { sessions, failures: [...failures, ...result.failures] }, ignoredFiles }
						: { status: 'error', message: '没有找到可解析的 JSONL 文件' }
				)
				stop()
			}
			if (!sources.length) return finish({ sessions: [], failures: [] })

			const completed = reused.length + failures.length
			const totalBytes = sources.reduce((total, item) => total + item.file.size, 0)
			const worker = new Worker(new URL('../../../lib/codex-session/parser.worker.ts', import.meta.url), { type: 'module' })
			signal.addEventListener('abort', () => worker.terminate(), { once: true })
			report({
				completedFiles: completed,
				totalFiles,
				currentName: sources[0].relativePath!,
				bytesRead: 0,
				totalBytes,
				records: 0,
				reusedFiles: reused.length
			})
			worker.onmessage = (event: MessageEvent<ParserWorkerResponse>) => {
				const response = event.data
				if (signal.aborted) return
				if (response.type === 'batch-progress')
					report({ ...response, completedFiles: completed + response.completedFiles, totalFiles, reusedFiles: reused.length })
				else if (response.type === 'batch-success') finish(response.result)
				else if (response.type === 'error') fail(response.message)
			}
			worker.onerror = event => fail(`解析 Worker 运行失败：${event.message || '未知错误'}`)
			// Each job owns a fresh worker; aborting the job ignores all of its later messages.
			worker.postMessage({ type: 'parse-batch', id: 1, sources })
		} catch (error) {
			fail(error instanceof Error ? error.message : '目录读取失败')
		}
	}

	function clear() {
		stop()
		filesRef.current.clear()
		setState({ status: 'idle' })
	}
	const fileFor = (key: string) => filesRef.current.get(key)?.getFile()

	return { state, parse, clear, fileFor }
}
