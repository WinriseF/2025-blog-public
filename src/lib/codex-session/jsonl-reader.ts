import { codexRecordSchema, type CodexRecord, type RecordEnvelope } from './record-utils'

type ReadProgress = { bytesRead: number; records: number; diagnostics: number }

export async function visitJsonlFile(
	file: File,
	visit: (envelope: RecordEnvelope) => void,
	onProgress?: (progress: ReadProgress) => void,
	signal?: AbortSignal
) {
	const prefix = new Uint8Array(await file.slice(0, 3).arrayBuffer())
	let offset = prefix[0] === 0xef && prefix[1] === 0xbb && prefix[2] === 0xbf ? 3 : 0
	let lineStart = offset
	let line = 1
	let diagnostics = 0
	let lastProgressAt = 0
	let records = 0
	const fragments: string[] = []
	const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

	function finishLine(tail: string, byteEnd: number, newline: boolean) {
		let text = tail
		if (fragments.length) {
			fragments.push(tail)
			text = fragments.join('')
			fragments.length = 0
		}
		if (text.endsWith('\r')) {
			text = text.slice(0, -1)
			if (newline) byteEnd--
		}
		if (!text) return
		const envelope: RecordEnvelope = { sequence: ++records, sourceRef: { line, byteStart: lineStart, byteEnd } }
		try {
			const parsed = codexRecordSchema.safeParse(JSON.parse(text))
			if (parsed.success) envelope.record = parsed.data
			else envelope.parseError = parsed.error.issues[0]?.message ?? '记录结构无效'
		} catch (error) {
			envelope.parseError = error instanceof Error ? error.message : String(error)
		}
		if (!envelope.record) diagnostics++
		visit(envelope)
	}

	const reader = file.slice(offset).stream().getReader()
	const cancel = () => { void reader.cancel().catch(() => {}) }
	signal?.addEventListener('abort', cancel, { once: true })
	try {
		for (;;) {
			signal?.throwIfAborted()
			const { value: chunk, done } = await reader.read()
			signal?.throwIfAborted()
			if (done) break
			let start = 0
			for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
				finishLine(decoder.decode(chunk.subarray(start, end)), offset + end, true)
				line++
				start = end + 1
				lineStart = offset + start
			}
			if (start < chunk.length) fragments.push(decoder.decode(chunk.subarray(start), { stream: true }))
			offset += chunk.length
			const now = performance.now()
			if (now - lastProgressAt >= 80) {
				lastProgressAt = now
				onProgress?.({ bytesRead: offset, records, diagnostics })
			}
		}
		finishLine(decoder.decode(), offset, false)
	} catch (error) {
		cancel()
		throw error
	} finally {
		signal?.removeEventListener('abort', cancel)
		reader.releaseLock()
	}
	onProgress?.({ bytesRead: offset, records, diagnostics })
	return { lineCount: lineStart === offset ? line - 1 : line, diagnosticCount: diagnostics }
}

export async function readJsonlFile(
	file: File,
	onProgress?: (progress: ReadProgress) => void,
	signal?: AbortSignal,
	project?: (record: CodexRecord) => CodexRecord
) {
	const records: RecordEnvelope[] = []
	const counts = await visitJsonlFile(file, envelope => {
		if (envelope.record && project) envelope.record = project(envelope.record)
		records.push(envelope)
	}, onProgress, signal)
	return { ...counts, records }
}
