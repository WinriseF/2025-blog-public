'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConversationPage } from '@winrisef/codex-session/audit'
import { sameVersion } from '@/lib/codex-session/collection'
import { isLargeSession } from '@/lib/codex-session/storage'
import { isCompressedLog } from '@/lib/codex-session/sdk'
import type { ParserWorkerRequest, ParserWorkerResponse, DetailResult, ImportProgress, SessionSummary } from '@/lib/codex-session/types'

type ParseOptions = {
	key?: string
	summary?: SessionSummary
	quick?: boolean
	reopen?: () => Promise<File | undefined>
}

type ParserState =
	| { status: 'idle' }
	| { status: 'reading'; summary: SessionSummary; page?: ConversationPage; loading: boolean }
	| { status: 'parsing'; progress: ImportProgress; summary?: SessionSummary; page?: ConversationPage }
	| { status: 'success'; original: File; file: File; result: DetailResult }
	| { status: 'error'; message: string }

export function useSessionParser() {
	const [state, setState] = useState<ParserState>({ status: 'idle' })
	// Retain at most the last drill-down. Large analyses expire quickly.
	const recent = useRef<{ key: string; value: Extract<ParserState, { status: 'success' }> } | null>(null)
	const expiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

	const discard = useCallback(() => {
		clearTimeout(expiry.current)
		recent.current = null
	}, [])
	useEffect(() => discard, [discard])
	const active = useRef<Worker | null>(null)
	const stop = useCallback(() => {
		active.current?.terminate()
		active.current = null
	}, [])
	useEffect(() => stop, [stop])

	function nextPage() {
		if (state.status !== 'reading' || state.loading || state.page?.end) return
		setState({ ...state, loading: true })
		active.current?.postMessage({ type: 'read-page' } satisfies ParserWorkerRequest)
	}

	function parse(file: File, { key, summary, quick = false, reopen }: ParseOptions = {}) {
		stop()
		const cached = recent.current
		if (!quick && key && cached?.key === key && sameVersion(cached.value.file, file)) {
			clearTimeout(expiry.current)
			return setState(cached.value)
		}
		discard()
		if (!file.size) return setState({ status: 'error', message: '文件为空，无法解析' })
		const compressed = isCompressedLog(file.name)
		let page: ConversationPage | undefined
		const progress = (bytesRead: number) =>
			setState({
				status: 'parsing',
				summary,
				page,
				progress: { currentName: file.name, totalBytes: file.size, bytesRead, decoded: compressed ? bytesRead : undefined }
			})
		try {
			const worker = new Worker(new URL('../../../lib/codex-session/parser.worker.ts', import.meta.url), { type: 'module' })
			active.current = worker
			const finish = (next: ParserState) => {
				if (active.current !== worker) return
				stop()
				if (next.status === 'error') discard()
				if (key && next.status === 'success' && next.result.trajectory.length <= 60000) recent.current = { key, value: next }
				setState(next)
			}
			worker.onmessage = async ({ data }: MessageEvent<ParserWorkerResponse>) => {
				if (active.current !== worker) return
				if (data.type === 'page') {
					page = data.page
					if (quick && summary) {
						if (page.end) stop()
						setState({ status: 'reading', summary, page, loading: false })
					} else progress(0)
				}
				if (data.type === 'progress') progress(data.bytesRead)
				if (data.type === 'success') finish({ status: 'success', original: file, file: data.snapshot ?? file, result: data.result })
				if (data.type === 'error') {
					if (data.stale && !quick && reopen) {
						const latest = await reopen().catch(() => undefined)
						if (active.current !== worker) return
						if (latest && latest.name === file.name && !sameVersion(file, latest)) {
							parse(latest, { key })
							return
						}
					}
					finish({ status: 'error', message: data.message })
				}
			}
			worker.onerror = event => finish({ status: 'error', message: event.message || '解析 Worker 运行失败' })
			worker.onmessageerror = () => finish({ status: 'error', message: '无法读取解析结果' })
			if (quick && summary) {
				setState({ status: 'reading', summary, loading: true })
				worker.postMessage({ type: 'read-page', file } satisfies ParserWorkerRequest)
			} else {
				progress(0)
				worker.postMessage({ type: 'parse', file, preview: isLargeSession(file.size, summary?.decodedBytes) } satisfies ParserWorkerRequest)
			}
		} catch (error) {
			stop()
			setState({ status: 'error', message: error instanceof Error ? error.message : '无法启动解析 Worker' })
		}
	}

	function clear(retain = false) {
		stop()
		if (retain && recent.current) {
			const large = recent.current.value.result.source.size > 256 * 1024 ** 2
			expiry.current = setTimeout(discard, large ? 45000 : 180000)
		} else discard()
		setState({ status: 'idle' })
	}
	return { state, parse, nextPage, clear, discard }
}
