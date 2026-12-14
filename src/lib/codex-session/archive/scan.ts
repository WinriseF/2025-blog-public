import { visitJsonlFile } from '../jsonl-reader'
import { asString, extractText, messageAttachmentCount, recordPayload, startsMessageTurn } from '../record-utils'
import { toolCallId } from '../tool-record'
import type { SessionCompressionRecord as Entry, SessionCompressionRuleId as Rule, SessionCompressionScan } from '../types'
import { recordKind, recordLabel, recordPreview } from './preview'
import { defaults, dropRules, rules } from './rules'
import { jsonBytes, processRecord } from './transform'

export type Progress = Parameters<typeof visitJsonlFile>[2]

function removalRule(kind: Entry['kind']): Rule {
	if (kind === 'user') return 'conversation-user'
	if (kind === 'assistant') return 'conversation-assistant'
	if (kind === 'tool-call' || kind === 'tool-result') return 'conversation-tools'
	return 'record'
}

type Candidate = { row: Entry; attachments: number }

// Consume attachment-bearing pairs too, so later copies of the same text stay aligned.
function pair(candidate: Candidate, text: string, queues: Map<string, Candidate[]>, explicitTurn: boolean) {
	if (!text || text.length > 256 * 1024) return
	const { row, attachments } = candidate
	const mirror = row.recordType === 'event_msg'
	const key = row.kind + ':' + text
	const opposite = queues.get(String(!mirror) + key)
	const other = opposite?.shift()
	if (other) {
		const [event, message] = mirror ? [row, other.row] : [other.row, row]
		if (!explicitTurn && Math.abs(row.sequence - other.row.sequence) > 2) return
		event.mirrorOf = message.sequence
		if (!attachments && !other.attachments && !event.media.length && !message.media.length) return event
		return
	}
	const own = String(mirror) + key
	const list = queues.get(own)
	if (list) list.push(candidate)
	else queues.set(structuredClone(own), [candidate])
}

export async function scanSessionCompression(file: File, progress?: Progress, signal?: AbortSignal): Promise<SessionCompressionScan> {
	const rows: Entry[] = []
	const stats = new Map((Object.keys(rules) as Rule[]).map(id => [id, { id, affectedRecords: 0, occurrences: 0, candidateBytes: 0 }]))
	function add(row: Entry, rule: Rule, bytes = row.byteSize) {
		row.actions.push(rule)
		const stat = stats.get(rule)!
		stat.affectedRecords++
		stat.occurrences += rule === 'inline-media' ? row.media.length : 1
		stat.candidateBytes += bytes
	}

	const names = new Map<string, string>()
	const mirrors = new Map<string, Candidate[]>()
	const contexts = new Map<string, string>()
	let lastToken: string | undefined, lastDeveloper: string | undefined, lastLimits: string | undefined
	let currentId: string | undefined,
		turn = 0,
		ended = false
	const { diagnosticCount } = await visitJsonlFile(
		file,
		({ record, sourceRef: ref, lineEnd, sequence, parseError }) => {
			const p = record ? recordPayload(record) : {}
			const type = asString(p.type)
			const kind = record ? recordKind(record) : 'invalid'
			const start = record?.type === 'event_msg' && type === 'task_started'
			const id = asString(p.turn_id)
			const startsTurn =
				start ||
				record?.type === 'turn_context' ||
				startsMessageTurn(kind, id, currentId, turn, ended) ||
				(!turn && ['tool-call', 'tool-result', 'token'].includes(kind))
			if (startsTurn) {
				if (!turn || ended || (id && currentId && id !== currentId) || (start && !id)) {
					turn++
					currentId = undefined
					mirrors.clear()
					lastToken = lastDeveloper = undefined
				}
				currentId = id ?? currentId
				ended = false
			}
			const row: Entry = {
				id: 'record-' + sequence,
				sequence,
				ref,
				end: lineEnd ?? ref.byteEnd,
				line: ref.line,
				turn,
				kind,
				mediaBytes: 0,
				media: [],
				label: record ? recordLabel(record, kind) : '无法解析',
				detail: record ? recordPreview(record, kind) : parseError,
				timestamp: record?.timestamp,
				byteSize: ref.byteEnd - ref.byteStart,
				recordType: record?.type,
				payloadType: type,
				actions: []
			}
			if (record) {
				const { media, mediaBytes, longest, sensitive, metadataHasMedia } = processRecord(record)
				Object.assign(row, { media, mediaBytes, longest })
				if (kind === 'tool-call' || kind === 'tool-result') {
					row.callId = toolCallId(p, sequence)
					row.toolName = asString(p.name)
					if (row.toolName) names.set(structuredClone(row.callId), structuredClone(row.toolName))
				}
				if (kind === 'reasoning') add(row, 'reasoning')
				if (record.type === 'world_state' || (record.type === 'event_msg' && type === 'thread_settings_applied')) add(row, 'runtime-snapshots')
				if (record.type === 'turn_context') {
					row.fields = []
					for (const key of ['collaboration_mode', 'permission_profile', 'file_system_sandbox_policy']) {
						const value = JSON.stringify(p[key])
						if (value !== undefined && contexts.get(key) === value) row.fields.push(key)
						if (value === undefined) contexts.delete(key)
						else contexts.set(key, value)
					}
					if (row.fields.length && !media.length)
						add(
							row,
							'runtime-context',
							row.fields.reduce((n, k) => n + jsonBytes(p[k]), 0)
						)
				}
				if (record.type === 'compacted' && p.replacement_history !== undefined) add(row, 'compaction-history', jsonBytes(p.replacement_history))
				// Audit compares direct tool calls byte-for-byte, including passthrough metadata.
				const metadata = p.internal_chat_message_metadata_passthrough
				if (kind !== 'tool-call' && metadata !== undefined && !metadataHasMedia) add(row, 'internal-metadata', jsonBytes(metadata))
				if (kind === 'developer' || (record.type === 'event_msg' && type === 'token_count')) {
					const signature = JSON.stringify(p)
					const previous = kind === 'developer' ? lastDeveloper : lastToken
					if (!media.length && previous === signature) add(row, 'duplicate-records')
					if (kind === 'developer') lastDeveloper = signature
					else {
						lastToken = signature
						const limits = JSON.stringify(p.rate_limits)
						if (limits !== undefined && limits === lastLimits && !media.length) add(row, 'rate-limits', jsonBytes(p.rate_limits))
						lastLimits = limits
					}
				}
				if (longest > 8192) add(row, 'tool-outputs', Math.max(0, longest - defaults.threshold))
				if (mediaBytes) add(row, 'inline-media', mediaBytes)
				if (sensitive) add(row, 'redact')
				if (!row.actions.some(rule => dropRules.has(rule))) add(row, removalRule(kind))
			}
			const entry = structuredClone(row)
			if (kind === 'user' || kind === 'assistant') {
				const text = record?.type === 'event_msg' ? asString(p.message) : extractText(p.content)
				if (text) {
					const event = pair({ row: entry, attachments: messageAttachmentCount(p) }, text, mirrors, !!currentId)
					if (event) add(event, 'event-messages', jsonBytes(text))
				}
			}
			rows.push(entry)
			if (record?.type === 'event_msg' && (type === 'task_complete' || type === 'turn_aborted')) ended = true
		},
		progress,
		signal
	)
	// A result can precede its call in the source.
	for (const row of rows) {
		if (!row.callId || row.toolName) continue
		row.toolName = names.get(row.callId)
		if (row.toolName) row.label = (row.kind === 'tool-call' ? '工具调用 · ' : '工具结果 · ') + row.toolName
	}
	return { rows, turnCount: turn, invalidRecords: diagnosticCount, rules: [...stats.values()] }
}
