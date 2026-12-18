import { useEffect, useRef, useState } from 'react'
import type { TraceReply, TraceTask } from '@/lib/codex-session/trajectory-reader'
import type { TraceEvent } from '@/lib/codex-session/types'

function read(task: TraceTask, receive: (reply: TraceReply) => void) {
	let worker: Worker | undefined
	const finish = (reply: TraceReply) => {
		worker?.terminate()
		receive(reply)
	}
	const fail = () => finish({ error: '无法启动 Session 读取器' })
	try {
		worker = new Worker(new URL('../../../../lib/codex-session/trajectory.worker.ts', import.meta.url), { type: 'module' })
		worker.onmessage = ({ data }: MessageEvent<TraceReply>) => finish(data)
		worker.onerror = fail
		worker.onmessageerror = fail
		worker.postMessage(task)
	} catch {
		fail()
	}
	return () => worker?.terminate()
}

export function useInspection(file: File, event: TraceEvent) {
	const [reply, setReply] = useState<TraceReply>()
	useEffect(() => read({ file, event }, setReply), [file, event])
	return {
		data: reply && 'inspection' in reply ? reply.inspection : undefined,
		error: reply && 'error' in reply ? reply.error : undefined
	}
}

export function useSearch(file: File, query: string) {
	const worker = useRef<Worker | null>(null)
	const [match, setMatch] = useState<{ file: File; query: string; lines: Set<number>; error?: string }>()
	useEffect(
		() => () => {
			worker.current?.terminate()
			worker.current = null
		},
		[file]
	)
	useEffect(() => {
		if (!query) return
		const timer = setTimeout(() => {
			const fail = () => {
				worker.current?.terminate()
				worker.current = null
				setMatch({ file, query, lines: new Set(), error: '无法启动 Session 搜索器' })
			}
			try {
				const current = (worker.current ??= new Worker(new URL('../../../../lib/codex-session/trajectory.worker.ts', import.meta.url), { type: 'module' }))
				current.onerror = current.onmessageerror = fail
				current.onmessage = ({ data }: MessageEvent<TraceReply>) => {
					if ('query' in data && data.query === query)
						setMatch('lines' in data ? { file, query, lines: new Set(data.lines) } : { file, query, lines: new Set(), error: data.error })
				}
				current.postMessage({ file, query } satisfies TraceTask)
			} catch {
				fail()
			}
		}, 280)
		return () => clearTimeout(timer)
	}, [file, query])
	return match?.file === file && match.query === query ? match : undefined
}
