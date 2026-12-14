import type { ExecDecodeResult } from './exec-parser'
import {
	asObject,
	asString,
	extractText,
	messageAttachmentCount,
	recordPayload,
	startsMessageTurn,
	type CodexRecord,
	type RecordEnvelope
} from './record-utils'
import { toolCallInput } from './tool-record'
import type { RequestActivity, SessionActivity, SourceRef, TraceEvent, TraceKind } from './types'

function preview(value: string) {
	return value.slice(0, 360).replace(/\s+/g, ' ').trim()
}

export function hasTraceText(recordType: string, type?: string) {
	return recordType === 'response_item'
		? type === 'message'
		: recordType === 'event_msg' && (type === 'user_message' || type === 'agent_message' || type === 'error')
}

export function messageText(record: CodexRecord) {
	const p = recordPayload(record)
	return extractText(record.type === 'response_item' ? p.content : p.message)
}

// Retain a bounded projection even for messages with inline images or huge instructions.
export function projectMessage(record: CodexRecord) {
	const p = recordPayload(record)
	const text = messageText(record)
	let fingerprint = 0
	for (let i = 0; i < text.length; i++) fingerprint = Math.imul(fingerprint ^ text.charCodeAt(i), 16777619)
	return {
		type: p.type,
		role: p.role,
		turn_id: asString(p.turn_id),
		preview: preview(text),
		fingerprint: text.length + '-' + fingerprint,
		attachments: messageAttachmentCount(p)
	}
}

function toolPreview(input: unknown) {
	const obj = asObject(input)
	const search = Array.isArray(obj?.search_query) ? asObject(obj.search_query[0])?.q : undefined
	const value = search ?? obj?.cmd ?? obj?.command ?? obj?.patch ?? obj?.file_path ?? obj?.path ?? obj?.query ?? obj?.url ?? obj?.description ?? input
	if (typeof value === 'string') return preview(value.match(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/m)?.[1] ?? value)
	if (Array.isArray(value)) return preview(value.join(' '))
	return preview(JSON.stringify(value) ?? '')
}

function messageKind(role: string | undefined, text: string): TraceKind {
	if (role === 'assistant') return 'assistant'
	if (role !== 'user') return 'system'
	return /^(?:# AGENTS\.md instructions|<environment_context>|<permissions instructions>)/.test(text) ? 'context' : 'user'
}

type AddEvent = (kind: TraceKind, text: string, before?: TraceEvent) => TraceEvent

// One queue per role and text, scoped to the turn. Repeated prompts must stay separate.
function pairMessage(
	record: CodexRecord,
	source: SourceRef,
	role: string | undefined,
	mirror: boolean,
	turnId: string | undefined,
	queues: Map<string, TraceEvent[]>,
	add: AddEvent
) {
	const p = recordPayload(record)
	const info = typeof p.fingerprint === 'string' && p.content === undefined && p.message === undefined ? p : projectMessage(record)
	const text = asString(info.preview) ?? ''
	const count = Number(info.attachments) || 0
	if (!text && !count && mirror) return
	const label = [text, count ? count + ' 个附件' : ''].filter(Boolean).join(' · ') || '无文本内容'
	const key = role + '-' + info.fingerprint + '-' + text
	const other = queues.get((mirror ? 'message:' : 'mirror:') + key)?.shift()
	if (other) {
		if (mirror) other.refs.push(source)
		else {
			other.refs.unshift(source)
			other.turnId ??= turnId
			if (count) other.preview = label
		}
		return
	}
	const event = add(messageKind(role, text), label)
	const own = (mirror ? 'mirror:' : 'message:') + key
	const list = queues.get(own)
	if (list) list.push(event)
	else queues.set(own, [event])
	return event
}

function stepLabel(step: RequestActivity) {
	return (
		[step.model, step.toolCallCount ? step.toolCallCount + ' 次工具调用' : '', step.reasoningOutputTokens ? '含推理输出' : ''].filter(Boolean).join(' · ') ||
		'模型步骤'
	)
}

export function buildTrajectory(envelopes: RecordEnvelope[], activity: SessionActivity, decoded: Map<string, ExecDecodeResult>) {
	const events: TraceEvent[] = []
	const steps = new Map(activity.requests.map(step => [step.sequence, step]))
	const tools = new Map<number, SessionActivity['tools']>()
	for (const tool of activity.tools) {
		const line = tool.sourceRefs[0].line
		const list = tools.get(line) ?? []
		list.push(tool)
		tools.set(line, list)
	}
	const eventIds = new Map<string, string>()
	const nestedInputs = new Map<string, unknown>()
	for (const batch of decoded.values()) for (const call of batch.calls) nestedInputs.set(call.id, call.input ?? call.inputSource)
	let turn = 0
	let turnId: string | undefined
	let ended = false
	const pending = new Map<number, { assistant?: TraceEvent; firstTool?: TraceEvent }>()
	const turns = new Map<string, number>()
	const mirrors = new Map<string, TraceEvent[]>()
	for (const { record, sourceRef, sequence } of envelopes) {
		if (!record) continue
		const p = recordPayload(record)
		const type = asString(p.type) ?? ''
		const runtime = record.type === 'event_msg'
		const message = record.type === 'response_item' && type === 'message'
		const mirror = runtime && (type === 'user_message' || type === 'agent_message')
		const role = mirror ? (type === 'user_message' ? 'user' : 'assistant') : asString(p.role)
		const context = record.type === 'turn_context'
		const start = runtime && type === 'task_started'
		const step = steps.get(sequence)
		const id = asString(p.turn_id) ?? step?.turnId
		if (
			start ||
			context ||
			((message || mirror) && startsMessageTurn(role, id, turnId, turn, ended)) ||
			(!turn && (step || tools.has(sourceRef.line))) ||
			(step && id && !turns.has(id) && turnId && id !== turnId)
		) {
			if (!turn || ended || (id && turnId && id !== turnId) || (start && !id)) {
				turn++
				turnId = undefined
				mirrors.clear()
			}
			ended = false
			turnId = id ?? turnId
		}
		if (turnId) turns.set(turnId, turn)
		const segmentTurn = step?.turnId ? (turns.get(step.turnId) ?? turn) : turn
		const segment = pending.get(segmentTurn) ?? {}
		pending.set(segmentTurn, segment)
		const add: AddEvent = (kind, text, before) => {
			const event: TraceEvent = { id: 'line-' + sourceRef.line, kind, turn, turnId, preview: text, timestamp: record.timestamp, refs: [sourceRef] }
			if (before) events.splice(events.lastIndexOf(before), 0, event)
			else events.push(event)
			return event
		}
		if (context) add('context', [asString(p.model), asString(p.cwd)].filter(Boolean).join('  ·  ') || '运行上下文')
		else if (record.type === 'compacted') add('compact', '上下文压缩')
		else if (runtime && (type === 'turn_aborted' || type === 'error')) add('error', type === 'turn_aborted' ? '回合中断' : asString(p.preview) || '运行错误')
		else if (message || mirror) {
			const event = pairMessage(record, sourceRef, role, mirror, turnId, mirrors, add)
			if (event?.kind === 'assistant') segment.assistant = event
		}
		for (const tool of tools.get(sourceRef.line) ?? []) {
			const parent = tool.continuationTargetId ?? (tool.parentCallId ? 'tool-' + tool.parentCallId : undefined)
			const input = tool.parentCallId && tool.callId ? nestedInputs.get(tool.callId) : (toolCallInput(p, type) ?? p.action)
			const batch = tool.callId ? decoded.get(tool.callId) : undefined
			const summary = batch?.calls.length
				? Array.from(new Set(batch.calls.map(c => c.name))).join(' · ') + (batch.calls.length > 1 ? '  /  ' + batch.calls.length + ' 个子调用' : '')
				: toolPreview(input)
			const event = add(parent ? 'subtool' : 'tool', preview(summary))
			event.id += '-' + tool.id
			event.tool = tool
			event.refs = tool.sourceRefs
			event.parentId = parent ? eventIds.get(parent) : undefined
			eventIds.set(tool.id, event.id)
			segment.firstTool ??= event
		}
		if (step) {
			// A usage record closes the segment. Place a standalone step before its first call.
			const target = segment.assistant ?? add('model', stepLabel(step), segment.firstTool)
			target.turn = segmentTurn
			target.turnId = step.turnId ?? target.turnId
			target.step = step
			if (segment.assistant) target.refs.push(step.sourceRef)
			pending.delete(segmentTurn)
		}
		if (runtime && (type === 'task_complete' || type === 'turn_aborted')) ended = true
	}
	return events
}
