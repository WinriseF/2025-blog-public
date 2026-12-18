import type { TraceIndex } from '@winrisef/codex-session/audit'
import { commandInput, type TraceTask, type TraceReply } from './trajectory-reader'
import { isCompressedLog, loadAudit, sessionError } from './sdk'

// One search Worker per immutable snapshot. Reuse a bounded index across edits.
let index: Promise<TraceIndex | undefined> | undefined
let latest = 0
let streaming: AbortController | undefined
self.onmessage = async ({ data }: MessageEvent<TraceTask>) => {
	const id = ++latest
	streaming?.abort()
	const send = (reply: TraceReply) => {
		if (id === latest) self.postMessage(reply)
	}
	try {
		const sdk = await loadAudit()
		if ('event' in data) return send({ inspection: await sdk.inspectTrace(data.file, data.event) })
		if ('commands' in data) {
			// Skip the shell audit filter to retain read-only and search commands.
			const options = { shell: false, maxRecordBytes: 512 * 1024 ** 2, maxDecodedBytes: 8 * 1024 ** 3 }
			const { result } = await sdk.analyzeDetail(commandInput(data.file, data.commands), options).catch(error => {
				// Chrome can return an unreadable decoded Blob when the browser's storage limit is hit.
				// Reuse the File selected at import, never reopen a potentially changed path.
				if (error?.code !== 'INPUT_READ' && error?.name !== 'NotReadableError') throw error
				const { original, commands } = data
				const input = isCompressedLog(original.name) ? original : commandInput(original, commands)
				return sdk.analyzeDetail(input, options)
			})
			const commands = result.processes
				.sort((a, b) => a.sequence - b.sequence)
				.map(p => p.command)
				.filter(cmd => cmd.trim())
			if (!commands.length) return send({ error: '没有可还原的命令，请查看解析诊断。' })
			return send({ commands: new Blob([commands.join('\n\n')], { type: 'text/plain;charset=utf-8' }) })
		}
		const { file, query } = data
		index ??= sdk.createTraceIndex(file).catch(error => {
			if (error.code !== 'RESOURCE_LIMIT') throw error
			return undefined
		})
		const resident = await index
		if (id !== latest) return
		if (!resident) {
			streaming = new AbortController()
			return send({ query, lines: await sdk.searchTrace(file, query, streaming.signal) })
		}
		const lines: number[] = []
		const limit = 10000
		for (;;) {
			const page = resident.search(query, { offset: lines.length, limit })
			lines.push(...page.lines)
			if (!page.lines.length || lines.length >= page.total) break
		}
		send({ query, lines })
	} catch (error) {
		if (id !== latest) return
		index = undefined
		const reason = error instanceof SyntaxError ? '记录格式无效' : error instanceof DOMException ? '日志快照不可用，请刷新后重试' : '处理日志时出错'
		if ('commands' in data) return send({ error: '导出命令失败，' + (error instanceof Error && error.name === 'SessionError' ? sessionError(error) : reason) })
		send('query' in data ? { query: data.query, error: '搜索日志失败，' + reason } : { error: '读取记录失败，' + reason })
	}
}
