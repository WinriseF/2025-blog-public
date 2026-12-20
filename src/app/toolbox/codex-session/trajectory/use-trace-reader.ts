import { toast } from 'sonner'
import { useEffect, useMemo, useRef, useState } from 'react'
import { commandSources } from '@winrisef/codex-session/analytics'
import type { TraceReply, TraceTask } from '@/lib/codex-session/trajectory-reader'
import { downloadBlob } from '@/lib/download-blob'
import type { ToolActivity, TraceEvent } from '@/lib/codex-session/types'

function read(task: TraceTask, receive: (reply: TraceReply) => void) {
	let worker: Worker | undefined
	const finish = (reply: TraceReply) => {
		worker?.terminate()
		if ('error' in reply) toast.error(reply.error)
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

export function useCommandExport(file: File, original: File, tools: ToolActivity[]) {
	const commands = useMemo(() => commandSources(tools), [tools])
	const [busy, setBusy] = useState(false)
	const stop = useRef<() => void>(undefined)
	useEffect(() => () => stop.current?.(), [file])

	function download() {
		if (busy || !commands.length) return
		setBusy(true)
		stop.current = read({ file, original, commands }, reply => {
			setBusy(false)
			if ('commands' in reply) {
				const name = file.name.replace(/\.jsonl(?:\.(?:gz|zst))?$/i, '') || 'codex-session'
				downloadBlob(reply.commands, name + '.commands.txt')
			}
		})
	}
	return { download, busy, disabled: busy || !commands.length }
}

export function useInspection(file: File, event: TraceEvent) {
	const [reply, setReply] = useState<TraceReply>()
	useEffect(() => read({ file, event }, setReply), [file, event])
	return {
		data: reply && 'inspection' in reply ? reply.inspection : undefined,
		loading: !reply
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
	const result = match?.file === file && match.query === query ? match : undefined
	useEffect(() => {
		if (result?.error) toast.error(result.error)
	}, [result])
	return result
}
