'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { isCompressedLog } from '@/lib/codex-session/sdk'
import type { ParserWorkerRequest, ParserWorkerResponse, DetailResult, ImportProgress } from '@/lib/codex-session/types'

type ParserState =
	| { status: 'idle' }
	| { status: 'parsing'; progress: ImportProgress }
	| { status: 'success'; file: File; original: File; result: DetailResult }
	| { status: 'error'; message: string }

export function useSessionParser() {
	const [state, setState] = useState<ParserState>({ status: 'idle' })
	const active = useRef<Worker | null>(null)
	const stop = useCallback(() => {
		active.current?.terminate()
		active.current = null
	}, [])
	useEffect(() => stop, [stop])

	function parse(file: File) {
		stop()
		if (!file.size) return setState({ status: 'error', message: '文件为空，无法解析' })
		const compressed = isCompressedLog(file.name)
		const progress = (bytesRead: number) =>
			setState({
				status: 'parsing',
				progress: { currentName: file.name, totalBytes: file.size, bytesRead, decoded: compressed ? bytesRead : undefined }
			})
		try {
			const worker = new Worker(new URL('../../../lib/codex-session/parser.worker.ts', import.meta.url), { type: 'module' })
			active.current = worker
			const finish = (next: ParserState) => {
				if (active.current !== worker) return
				stop()
				setState(next)
			}
			worker.onmessage = ({ data }: MessageEvent<ParserWorkerResponse>) => {
				if (active.current !== worker) return
				if (data.type === 'progress') progress(data.bytesRead)
				if (data.type === 'success') finish({ status: 'success', file: data.snapshot, original: file, result: data.result })
				if (data.type === 'error') finish({ status: 'error', message: data.message })
			}
			worker.onerror = event => finish({ status: 'error', message: event.message || '解析 Worker 运行失败' })
			worker.onmessageerror = () => finish({ status: 'error', message: '无法读取解析结果' })
			progress(0)
			worker.postMessage({ type: 'parse', file } satisfies ParserWorkerRequest)
		} catch (error) {
			stop()
			setState({ status: 'error', message: error instanceof Error ? error.message : '无法启动解析 Worker' })
		}
	}

	function clear() {
		stop()
		setState({ status: 'idle' })
	}
	return { state, parse, clear }
}
