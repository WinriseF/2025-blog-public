import { summarizeSession } from './collection'
import { buildSessionActivitySummary, eventStatus, explicitDurationMs } from './activity-analysis'
import { asObject, asString, recordPayload, type CodexRecord, type RecordEnvelope } from './record-utils'
import { collectSessionMetadata } from './session-metadata'
import { buildSessionPerformance } from './performance'
import { isContinuationTool, isResponseToolCallType, isResponseToolOutputType, parseToolResult, toolCallInput, toolIdentifiers, toolResultValue } from './tool-record'
import { buildTokenUsage } from './token-usage'
import type { ParseDiagnostic, SessionSource, SessionSummary } from './types'

type SourceDescriptor = Omit<SessionSource, 'recordCount'>

function summaryPayload(record: CodexRecord) {
	const payload = recordPayload(record)
	const type = asString(payload.type)
	if (record.type === 'session_meta') {
		const { id, session_id, cwd, timestamp, cli_version, model, forked_from_id, parent_session_id, source, thread_source, originator } = payload
		return {
			id, session_id, cwd, timestamp, cli_version, model, forked_from_id, parent_session_id,
			source, thread_source, originator, git: { branch: asObject(payload.git)?.branch }
		}
	}
	if (record.type === 'turn_context') return { turn_id: payload.turn_id, cwd: payload.cwd, model: payload.model }
	if (record.type === 'event_msg') {
		if (type === 'token_count') {
			const info = asObject(payload.info)
			if (!info) return { type }
			const { total_token_usage, last_token_usage, model_context_window } = info
			return { type, info: { total_token_usage, last_token_usage, model_context_window } }
		}
		if (type === 'task_started') return { type, turn_id: payload.turn_id, started_at: payload.started_at }
		if (type === 'task_complete' || type === 'turn_aborted') {
			const { turn_id, duration_ms, time_to_first_token_ms } = payload
			return { type, turn_id, duration_ms, time_to_first_token_ms }
		}
		if (type === 'exec_command_end' || type === 'mcp_tool_call_end' || type === 'web_search_end' || type === 'patch_apply_end') {
			const invocation = asObject(payload.invocation)
			const duration = asObject(payload.duration)
			return {
				type, turn_id: payload.turn_id, call_id: payload.call_id, status: eventStatus(payload, false),
				duration: duration && { secs: duration.secs, nanos: duration.nanos },
				invocation: invocation && { server: invocation.server, tool: invocation.tool }
			}
		}
		return { type }
	}
	if (record.type !== 'response_item') return
	if (isResponseToolCallType(type) || type === 'tool_search_call') {
		const name = asString(payload.name) ?? type
		const ids = isContinuationTool(name) ? toolIdentifiers(toolCallInput(payload, type)) : undefined
		const input = ids && { session_id: ids.sessionId, cell_id: ids.cellId }
		return { type, name, call_id: payload.call_id, id: payload.id, [type === 'local_shell_call' ? 'action' : 'arguments']: input }
	}
	if (isResponseToolOutputType(type) || type === 'tool_search_output') {
		const value = toolResultValue(payload)
		const { status, exitCode, sessionId, cellId } = parseToolResult(value, false)
		const duration = explicitDurationMs(value)
		const result = {
			status, is_error: status === 'failed', exit_code: exitCode, session_id: sessionId, cell_id: cellId,
			wall_time_seconds: duration === undefined ? undefined : duration / 1000
		}
		return { type, call_id: payload.call_id, id: payload.id, result }
	}
	if (type === 'web_search_call') return { type, status: parseToolResult(payload, false).status }
	return { type, role: asString(payload.role) }
}

export function projectSummaryRecord(record: CodexRecord): CodexRecord {
	// V8 can represent a parsed string as a slice of the entire JSON line.
	// Copy only the projection, so even a retained timestamp cannot pin a snapshot.
	return structuredClone({ type: record.type, timestamp: record.timestamp, payload: summaryPayload(record) })
}

export function parseCodexSessionSummary(key: string, relativePath: string | undefined, source: SourceDescriptor, envelopes: RecordEnvelope[]): SessionSummary {
	const collected = collectSessionMetadata(envelopes)
	if (!collected.recognizedRecords) throw new Error('文件中没有可识别的 Codex Session 记录')
	const diagnostics: ParseDiagnostic[] = []
	for (const envelope of envelopes) if (!envelope.record) diagnostics.push({
		id: `diagnostic-jsonl-${envelope.sequence}`,
		severity: 'warning',
		code: 'JSONL_LINE_INVALID',
		message: `第 ${envelope.sourceRef.line} 行无法解析`,
		sourceRef: envelope.sourceRef
	})
	const tokenUsage = buildTokenUsage(envelopes, Boolean(collected.meta.isSubagent || collected.meta.forkedFromId), diagnostics)
	const performance = buildSessionPerformance(envelopes, tokenUsage)
	const activity = buildSessionActivitySummary(envelopes, tokenUsage, performance)

	return summarizeSession(key, relativePath, {
		source: { ...source, recordCount: envelopes.length },
		meta: collected.meta,
		tokenUsage,
		activity,
		performance,
		diagnostics
	})
}
