import { asObject, asString, recordPayload, type CodexRecord } from '../record-utils'
import type { SessionCompressionRecord as Entry, SessionCompressionRuleId as Rule, ArchiveMedia } from '../types'
import { defaults, type OutputOptions } from './rules'

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
export const jsonBytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length
const dataUri = /data:((?:image|audio|video)\/[\w.+-]+)(?:;[\w=.-]+)*;base64,[A-Za-z0-9+/=]+/gi
export function withoutInlineMedia(text: string) {
	return text.replace(dataUri, (_, type: string) => '[内嵌媒体 ' + type + ']')
}
const secrets = /(?:\b(?:sk-(?:proj-)?[\w-]{20,}|gh[pousr]_[\w]{20,}|github_pat_[\w]{20,}|AKIA[A-Z0-9]{16})\b|\bBearer\s+[\w.~-]{16,})/gi
const sensitiveKey = /^(?:api[_-]?key|access[_-]?token|password|secret|authorization)$/i
const outputFields = new Set(['text', 'output', 'stdout', 'stderr', 'aggregated_output', 'result', 'content', 'message', 'data'])
function truncate(text: string, bytes: Uint8Array, options: OutputOptions) {
	if (bytes.length <= options.threshold) return text
	let end = options.head,
		start = bytes.length - options.tail
	if (end >= start) return text
	while (end > 0 && (bytes[end] & 192) === 128) end--
	while (start < bytes.length && (bytes[start] & 192) === 128) start++
	const marker = '\n…[已省略 ' + (start - end) + ' 字节]…\n'
	if (end + bytes.length - start + encoder.encode(marker).length >= bytes.length) return text
	return decoder.decode(bytes.subarray(0, end)) + marker + decoder.decode(bytes.subarray(start))
}

function rawImageMime(parent: Record<string, unknown>, key: string, value: string) {
	const generated = (parent.type === 'image_generation_end' || parent.type === 'image_generation_call') && key === 'result'
	const mime = asString(parent.mimeType ?? parent.mime_type ?? parent.media_type)
	const imageData = ['data', 'b64_json', 'image_base64', 'base64', 'images', 'image_url', 'image'].includes(key)
	if (!generated && !imageData) return
	const known = value.startsWith('iVBORw0KGgo')
		? 'image/png'
		: value.startsWith('/9j/')
			? 'image/jpeg'
			: /^UklGR.{6}XRUJQ/.test(value)
				? 'image/webp'
				: value.startsWith('R0lGOD')
					? 'image/gif'
					: undefined
	const declared = mime?.startsWith('image/') ? mime : undefined
	if (!known && !declared && !generated && key !== 'b64_json' && key !== 'image_base64') return
	if (value.length && /^[a-z0-9+/]+=*$/i.test(value)) return known ?? declared ?? 'image/unknown'
}

type RecordOptions = {
	rules?: Rule[]
	options?: OutputOptions
	keep?: number[]
	previewIndex?: number
	collect?: (value: string) => void
}

// Traversal order is shared by the scan, media picker and export. Remove fields only after visiting them.
export function processRecord(record: CodexRecord, { rules = [], options = defaults, keep, previewIndex, collect }: RecordOptions = {}) {
	const payload = recordPayload(record)
	const media: ArchiveMedia[] = []
	const retained = new Set(keep)
	let mediaBytes = 0,
		longest = 0,
		sensitive = false
	let preview: string | undefined
	let history = false
	let metadataHasMedia = false
	function attachment(value: string, type: string) {
		collect?.(value)
		const index = media.length
		const bytes = value.length
		media.push({ type: type.toLowerCase(), bytes, history })
		mediaBytes += bytes
		if (index === previewIndex && /^image\/(png|jpeg|gif|webp|avif)$/i.test(type) && bytes <= 16 * 1024 * 1024)
			preview = /^data:/i.test(value) ? value : 'data:' + type + ';base64,' + value
		return rules.includes('inline-media') && !retained.has(index) ? '[内嵌媒体已裁剪：' + type + '，原始 ' + bytes + ' 字节]' : value
	}
	function walk(value: unknown, key: string, parent: Record<string, unknown>, output: boolean): unknown {
		if (typeof value === 'string') {
			const mime = rawImageMime(parent, key, value)
			if (mime) return attachment(value, mime)
			function redact(part: string) {
				const safe = sensitiveKey.test(key) && part ? '[已隐藏]' : part.replace(secrets, '[已隐藏]')
				if (safe !== part) sensitive = true
				return rules.includes('redact') ? safe : part
			}
			// Never mask or truncate bytes inside an attachment, even in a mixed text field.
			let cursor = 0,
				prefix = ''
			for (const match of value.matchAll(dataUri)) {
				prefix += redact(value.slice(cursor, match.index)) + attachment(match[0], match[1])
				cursor = match.index + match[0].length
			}
			if (cursor) return prefix + redact(value.slice(cursor))
			const text = redact(value)
			if (output && outputFields.has(key)) {
				const bytes = encoder.encode(text)
				longest = Math.max(longest, bytes.length)
				if (rules.includes('tool-outputs')) return truncate(text, bytes, options)
			}
			return text
		}
		if (Array.isArray(value)) return value.map(item => walk(item, key, parent, output))
		const obj = asObject(value)
		if (!obj) return value
		const copy: Record<string, unknown> = Object.create(null)
		for (const [name, item] of Object.entries(obj)) {
			const isOutput = output && !['changes', 'patch', 'diff', 'arguments', 'input', 'invocation', 'metadata', 'replacement_history'].includes(name)
			copy[name] = walk(item, name, obj, isOutput)
		}
		return copy
	}
	const type = String(payload.type)
	const tool =
		(record.type === 'response_item' && type.endsWith('_output')) || (record.type === 'event_msg' && ['exec_command_end', 'mcp_tool_call_end'].includes(type))
	const next = { ...payload }
	for (const [key, value] of Object.entries(payload)) {
		history = record.type === 'compacted' && key === 'replacement_history'
		const before = media.length
		next[key] = walk(value, key, payload, tool && outputFields.has(key))
		if (key === 'internal_chat_message_metadata_passthrough') metadataHasMedia = media.length > before
	}
	return { next, media, mediaBytes, longest, sensitive, preview, metadataHasMedia }
}

export function rewriteRecord(record: CodexRecord, row: Entry, rules: Rule[], options: OutputOptions, keep?: number[]) {
	const payload = rules.some(r => ['inline-media', 'tool-outputs', 'redact'].includes(r))
		? processRecord(record, { rules, options, keep }).next
		: { ...recordPayload(record) }
	if (rules.includes('compaction-history')) delete payload.replacement_history
	if (rules.includes('event-messages')) delete payload.message
	if (rules.includes('runtime-context')) for (const key of row.fields ?? []) delete payload[key]
	if (rules.includes('rate-limits')) delete payload.rate_limits
	if (rules.includes('internal-metadata')) delete payload.internal_chat_message_metadata_passthrough
	return { ...record, payload }
}
