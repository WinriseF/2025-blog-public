import { parseDetail } from './detail'
import { openSessionFile, sourceProgress } from './archive/gzip'
import { readJsonlFile } from './jsonl-reader'
import { parseCodexSessionSummary, projectSummaryRecord } from './summary-parser'
import type { ParserWorkerRequest, ParserWorkerResponse, SessionBatchFailure, SessionSummary } from './types'

let active: { id: number; controller: AbortController } | undefined

function post(message: ParserWorkerResponse) {
	self.postMessage(message)
}

self.onmessage = async (event: MessageEvent<ParserWorkerRequest>) => {
	const request = event.data
	if (request.type === 'cancel') {
		if (active?.id === request.id) active.controller.abort()
		return
	}

	active?.controller.abort()
	const controller = new AbortController()
	active = { id: request.id, controller }

	try {
		if (request.type === 'parse-batch') {
			const sessions: SessionSummary[] = []
			const failures: SessionBatchFailure[] = []
			const totalBytes = request.sources.reduce((total, source) => total + source.file.size, 0)
			let completedBytes = 0
			let completedRecords = 0

			for (let index = 0; index < request.sources.length; index++) {
				const source = request.sources[index]
				if (controller.signal.aborted || active?.id !== request.id) return
				try {
					const file = await openSessionFile(source.file, controller.signal)
					const parsed = await readJsonlFile(
						file,
						progress => {
							if (active?.id !== request.id || controller.signal.aborted) return
							post({
								type: 'batch-progress',
								id: request.id,
								completedFiles: index,
								totalFiles: request.sources.length,
								currentName: source.relativePath ?? source.file.name,
								bytesRead: completedBytes + sourceProgress(source.file, file, progress.bytesRead),
								totalBytes,
								records: completedRecords + progress.records
							})
						},
						controller.signal,
						projectSummaryRecord
					)
					const summary = parseCodexSessionSummary(
						source.key,
						source.relativePath,
						{
							name: source.file.name,
							size: source.file.size,
							lastModified: source.file.lastModified,
							lineCount: parsed.lineCount
						},
						parsed.records
					)
					sessions.push(summary)
					completedRecords += parsed.records.length
				} catch (error) {
					if (controller.signal.aborted) throw error
					failures.push({
						key: source.key,
						name: source.file.name,
						relativePath: source.relativePath,
						message: error instanceof Error ? error.message : 'Session 解析失败'
					})
				}
				completedBytes += source.file.size
			}

			if (active?.id !== request.id || controller.signal.aborted) return
			post({ type: 'batch-success', id: request.id, result: { sessions, failures } })
			return
		}

		const file = await openSessionFile(request.file, controller.signal)
		const { result, snapshot } = await parseDetail(file, controller.signal, file === request.file, progress => {
			if (active?.id !== request.id || controller.signal.aborted) return
			post({ type: 'progress', id: request.id, bytesRead: sourceProgress(request.file, file, progress.bytesRead), records: progress.records })
		})
		if (active?.id !== request.id || controller.signal.aborted) return
		post({ type: 'success', id: request.id, result, snapshot })
	} catch (error) {
		if (!controller.signal.aborted && active?.id === request.id)
			post({ type: 'error', id: request.id, message: error instanceof Error ? error.message : 'Session 解析失败' })
	} finally {
		if (active?.id === request.id) active = undefined
	}
}
