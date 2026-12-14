import { inspectTrace, searchTrace, type TraceTask, type TraceReply } from './trajectory-reader'

self.onmessage = async ({ data }: MessageEvent<TraceTask>) => {
	try {
		const reply: TraceReply = 'query' in data ? { lines: await searchTrace(data.file, data.query) } : { inspection: await inspectTrace(data.file, data.event) }
		self.postMessage(reply)
	} catch (error) {
		const action = 'query' in data ? '搜索日志' : '读取记录'
		const reason = error instanceof SyntaxError ? '记录格式无效' : error instanceof DOMException ? '日志快照不可用，请刷新后重试' : '处理日志时出错'
		self.postMessage({ error: action + '失败，' + reason })
	}
}
