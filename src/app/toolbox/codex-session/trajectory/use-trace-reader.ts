import { useEffect, useState } from 'react'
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
	const [match, setMatch] = useState<{ query: string; lines: Set<number>; error?: string }>()
	useEffect(() => {
		if (!query) return
		let cancel: (() => void) | undefined
		const timer = setTimeout(() => {
			cancel = read({ file, query }, reply => {
				if ('lines' in reply) setMatch({ query, lines: new Set(reply.lines) })
				if ('error' in reply) setMatch({ query, lines: new Set(), error: reply.error })
			})
		}, 280)
		return () => {
			clearTimeout(timer)
			cancel?.()
		}
	}, [file, query])
	return match?.query === query ? match : undefined
}
