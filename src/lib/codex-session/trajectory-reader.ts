import { decodeExecSource } from './exec-parser'
import { visitJsonlFile } from './jsonl-reader'
import { asObject, asString, recordPayload, type CodexRecord } from './record-utils'
import { toolCallInput } from './tool-record'
import { hasTraceText, messageText } from './trajectory'
import type { TraceEvent } from './types'

function display(value: unknown) {
	return typeof value === 'string' ? value : (JSON.stringify(value, null, 2) ?? '')
}

function fields(record: CodexRecord) {
	const p = recordPayload(record)
	const type = asString(p.type) ?? ''
	if (hasTraceText(record.type, type)) return { message: messageText(record) }
	if (record.type === 'turn_context') return { message: display(p) }
	if (
		(record.type === 'response_item' && type.endsWith('_output')) ||
		(record.type === 'event_msg' && ['exec_command_end', 'patch_apply_end', 'web_search_end', 'mcp_tool_call_end'].includes(type))
	) {
		const value = p.output ?? p.result ?? p
		if (Array.isArray(value))
			return {
				output: value
					.map(item => {
						const block = asObject(item)
						if (block?.type === 'input_image' || block?.type === 'image') return '[图片]'
						return asString(block?.text) ?? display(item)
					})
					.join('\n')
			}
		return { output: display(value) }
	}
	if (record.type === 'response_item' && type.endsWith('_call')) return { input: display(toolCallInput(p, type) ?? p.action) }
	return {}
}

// Search only displayable fields. Exclude reasoning and replacement histories.
export async function searchTrace(file: File, query: string) {
	const found: number[] = []
	await visitJsonlFile(file, ({ record, sourceRef }) => {
		if (record && Object.values(fields(record)).some(value => value?.toLowerCase().includes(query))) found.push(sourceRef.line)
	})
	return found
}

const FIELD_LIMIT = 256 * 1024
function bounded(text: string) {
	return text.length > FIELD_LIMIT ? text.slice(0, FIELD_LIMIT) + '\n… 内容过长，已截断' : text
}

export async function inspectTrace(file: File, event: TraceEvent) {
	let message = '',
		input = '',
		output = '',
		raw = ''
	const attachments: string[] = []
	for (const ref of event.refs) {
		const text = await file.slice(ref.byteStart, ref.byteEnd).text()
		const record: CodexRecord = JSON.parse(text)
		const value = fields(record)
		const p = recordPayload(record)
		if (record.type === 'response_item' && p.type === 'message' && Array.isArray(p.content)) {
			for (const part of p.content) {
				const block = asObject(part)
				if (!block || !/image|file/.test(String(block.type))) continue
				attachments.push((asString(block.filename) ?? asString(block.name) ?? (/image/.test(String(block.type)) ? '图片' : '文件')).slice(0, 180))
				if (attachments.length === 100) break
			}
		}
		if (value.message && !message) message = bounded(value.message)
		if (value.input && !input) {
			const parent = event.tool?.parentCallId
			const child = parent ? decodeExecSource(value.input, parent).calls.find(call => call.id === event.tool?.callId) : undefined
			input = bounded(child ? display(child.input ?? child.inputSource ?? child.source) : value.input)
		}
		if (value.output && output.length < FIELD_LIMIT) output = bounded(output + (output ? '\n\n' : '') + value.output)
		if (raw.length < FIELD_LIMIT) raw = bounded(raw + (raw ? '\n\n' : '') + 'L' + ref.line + '\n' + (text.length > FIELD_LIMIT ? text : display(record)))
	}
	return { message, input, output, raw, attachments }
}
export type Inspection = Awaited<ReturnType<typeof inspectTrace>>
export type TraceTask = { file: File; query: string } | { file: File; event: TraceEvent }
export type TraceReply = { lines: number[] } | { inspection: Inspection } | { error: string }
