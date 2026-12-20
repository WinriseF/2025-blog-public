import type { createTraceReader } from '@winrisef/codex-session/audit'
import type { TraceTask, TraceReply } from './trajectory-reader'
import { loadAudit, sessionError } from './sdk'

// The UI terminates this Worker when it closes the snapshot.
let reader: ReturnType<typeof createTraceReader> | undefined
let active: AbortController | undefined
self.onmessage = async ({ data }: MessageEvent<TraceTask>) => {
	active?.abort()
	active = new AbortController()
	const { signal } = active
	const send = (reply: TraceReply) => {
		if (!signal.aborted) self.postMessage(reply)
	}
	try {
		const sdk = await loadAudit()
		signal.throwIfAborted()
		if ('event' in data) return send({ inspection: await sdk.inspectEvent(data.file, data.event, signal) })
		if ('commands' in data) {
			const commands = await sdk.exportCommands(data.file, data.commands, signal).catch(error => {
				// A temporary snapshot can become unreadable under browser storage pressure.
				// Retry with the original File. The SDK streams compressed sources from the start.
				if (data.original === data.file || (error?.code !== 'INPUT_READ' && error?.name !== 'NotReadableError')) throw error
				return sdk.exportCommands(data.original, data.commands, signal)
			})
			if (!commands.length) return send({ error: '没有可还原的命令，请查看解析诊断。' })
			return send({ commands: new Blob([commands.join('\n\n')], { type: 'text/plain;charset=utf-8' }) })
		}
		reader ??= sdk.createTraceReader(data.file)
		send({ query: data.query, lines: await reader.search(data.query, signal) })
	} catch (error) {
		if (signal.aborted) return
		reader?.dispose()
		reader = undefined
		const reason = error instanceof SyntaxError ? '记录格式无效' : error instanceof DOMException ? '日志快照不可用，请刷新后重试' : '处理日志时出错'
		if ('commands' in data) return send({ error: '导出命令失败，' + (error instanceof Error && error.name === 'SessionError' ? sessionError(error) : reason) })
		send('query' in data ? { query: data.query, error: '搜索日志失败，' + reason } : { error: '读取记录失败，' + reason })
	}
}
