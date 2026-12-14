import { asNumber, asObject, asString, extractText, recordPayload, type CodexRecord } from '../record-utils'
import { isResponseToolCallType, isResponseToolOutputType } from '../tool-record'
import type { SessionCompressionRecordKind } from '../types'
import { jsonBytes } from './transform'

const TOOL_EVENT_TYPES = new Set(['exec_command_end', 'mcp_tool_call_end', 'web_search_end', 'patch_apply_end', 'image_generation_end'])

function shortText(value: string, limit = 320) {
	const normalized = value
		.slice(0, limit * 4)
		.replace(/data:((?:image|audio|video)\/[^;,]+)[^,]*;base64,[A-Za-z0-9+/=]+/gi, (_, type: string) => `[内嵌媒体 ${type}]`)
		.replace(/\s+/g, ' ')
		.trim()
	return normalized.length > limit ? `${normalized.slice(0, limit)}…` : normalized
}

function valuePreview(value: unknown, depth = 0): string {
	if (value == null || depth > 2) return ''
	if (typeof value === 'string') return shortText(value)
	if (typeof value === 'number' || typeof value === 'boolean') return String(value)
	if (Array.isArray(value))
		return shortText(
			value
				.slice(0, 4)
				.map(item => valuePreview(item, depth + 1))
				.filter(Boolean)
				.join(' · ')
		)
	const object = asObject(value)
	if (!object) return ''
	for (const key of ['text', 'message', 'content', 'output', 'cmd', 'command', 'query', 'path']) {
		const text = valuePreview(object[key], depth + 1)
		if (text) return text
	}
	return shortText(
		Object.entries(object)
			.slice(0, 5)
			.map(([key, child]) => `${key}: ${valuePreview(child, depth + 1) || '…'}`)
			.join(' · ')
	)
}

export function recordKind(record: CodexRecord): SessionCompressionRecordKind {
	const payload = recordPayload(record)
	const type = asString(payload.type)
	if (record.type === 'response_item') {
		const role = asString(payload.role)
		if (type === 'message' && (role === 'system' || role === 'developer' || role === 'user' || role === 'assistant')) return role
		if (type === 'reasoning') return 'reasoning'
		if (isResponseToolOutputType(type) || type === 'tool_search_output') return 'tool-result'
		if (isResponseToolCallType(type) || type === 'tool_search_call' || type === 'web_search_call') return 'tool-call'
	}
	if (record.type === 'event_msg' && type === 'agent_reasoning') return 'reasoning'
	if (record.type === 'event_msg' && TOOL_EVENT_TYPES.has(type ?? '')) return 'tool-result'
	if (record.type === 'event_msg' && type === 'user_message') return 'user'
	if (record.type === 'event_msg' && type === 'agent_message') return 'assistant'
	if (record.type === 'token_usage_record' || (record.type === 'event_msg' && type === 'token_count')) return 'token'
	if (record.type === 'turn_context' || record.type === 'world_state' || type === 'thread_settings_applied') return 'context'
	if (record.type === 'session_meta') return 'metadata'
	if (record.type === 'compacted') return 'compaction'
	if (record.type === 'event_msg') return 'event'
	return 'unknown'
}

const labels = {
	system: '系统提示',
	developer: '开发者指令',
	user: '用户消息',
	assistant: '助手回复',
	reasoning: 'AI 思考',
	context: '运行上下文',
	token: 'Token 统计',
	metadata: 'Session 元数据',
	compaction: '上下文压缩',
	invalid: '无法解析'
}

export function recordLabel(record: CodexRecord, kind: SessionCompressionRecordKind) {
	const payload = recordPayload(record)
	const type = asString(payload.type)
	const name = asString(payload.name)
	if (kind === 'tool-call') return name ? `工具调用 · ${name}` : '工具调用'
	if (kind === 'tool-result') return `工具结果 · ${name ?? type ?? record.type}`
	if (kind === 'event') return `事件 · ${type ?? record.type}`
	if (kind === 'unknown') return type ? `${record.type} · ${type}` : record.type
	return labels[kind]
}

export function recordPreview(record: CodexRecord, kind: SessionCompressionRecordKind) {
	const payload = recordPayload(record)
	if (kind === 'user' || kind === 'assistant' || kind === 'system' || kind === 'developer')
		return shortText(extractText(payload.content ?? payload.message)) || '空消息'
	if (kind === 'reasoning') {
		const text = shortText(extractText(payload.summary ?? payload.content ?? payload.text))
		return text || (payload.encrypted_content ? `加密思考内容 · ${formatByteLabel(jsonBytes(payload.encrypted_content))}` : '思考记录')
	}
	if (kind === 'tool-call') return valuePreview(payload.arguments ?? payload.input ?? payload.params) || asString(payload.name) || '无参数'
	if (kind === 'tool-result') return valuePreview(payload.output ?? payload.result) || asString(payload.call_id) || asString(payload.id) || '无结果正文'
	if (kind === 'token') {
		const usage = asObject(payload.usage ?? asObject(payload.info)?.total_token_usage)
		return usage
			? `总计 ${asNumber(usage.total_tokens)?.toLocaleString('zh-CN') ?? '—'} · Output ${asNumber(usage.output_tokens)?.toLocaleString('zh-CN') ?? '—'} · Reasoning ${asNumber(usage.reasoning_output_tokens)?.toLocaleString('zh-CN') ?? '—'}`
			: 'Token 状态记录'
	}
	if (kind === 'context' || kind === 'metadata') {
		return (
			[asString(payload.cwd), asString(payload.model), asString(payload.turn_id), asString(payload.id)].filter(Boolean).join(' · ') || valuePreview(payload)
		)
	}
	if (kind === 'compaction')
		return (
			shortText(extractText(payload.message ?? payload.summary)) ||
			`replacement_history ${Array.isArray(payload.replacement_history) ? payload.replacement_history.length : 0} 项`
		)
	return valuePreview(payload) || '无可预览正文'
}

function formatByteLabel(bytes: number) {
	if (bytes < 1024) return `${bytes} B`
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
	return `${(bytes / 1024 / 1024).toFixed(1)} MiB`
}
