import { hasTraceText, projectMessage } from './trajectory'
import { summarizeSession } from './collection'
import { buildSessionActivity, eventStatus, recordedDurationMs } from './activity-analysis'
import { asObject, asString, recordPayload, type CodexRecord, type RecordEnvelope } from './record-utils'
import { collectSessionMetadata } from './session-metadata'
import { buildSessionPerformance } from './performance'
import { isContinuationTool, isResponseToolCallType, isResponseToolOutputType, parseToolResult, processOutputPreview, toolCallInput, toolIdentifiers, toolResultValue } from './tool-record'
import { buildTokenUsage } from './token-usage'
import type { ParseDiagnostic, SessionSource, SessionSummary } from './types'

type SourceDescriptor = Omit<SessionSource, 'recordCount'>

function auditPayload(record: CodexRecord, detail: boolean) {
	const payload = recordPayload(record)
	const type = asString(payload.type)
	if (detail && hasTraceText(record.type, type)) return projectMessage(record)
	if (record.type === 'session_meta') {
		const { id, session_id, cwd, timestamp, cli_version, model, forked_from_id, parent_session_id, source, thread_source, originator } = payload
		return {
			id, session_id, cwd, timestamp, cli_version, model, forked_from_id, parent_session_id,
			source, thread_source, originator, git: { branch: asObject(payload.git)?.branch }
		}
	}
	if (record.type === 'turn_context') return { turn_id: payload.turn_id, cwd: payload.cwd, model: payload.model }
	if (record.type === 'token_usage_record') {
		const { response_id, turn_id, usage, thread_token_usage, model } = payload
		return { response_id, turn_id, usage, thread_token_usage, model }
	}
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
				type, turn_id: payload.turn_id, call_id: payload.call_id, status: eventStatus(payload),
				...(detail && type === 'patch_apply_end' && { changes: payload.changes, success: payload.success }),
				duration: duration && { secs: duration.secs, nanos: duration.nanos },
				invocation: invocation && { server: invocation.server, tool: invocation.tool }
			}
		}
		return { type }
	}
	if (record.type !== 'response_item') return
	if (isResponseToolCallType(type) || type === 'tool_search_call') {
		if (detail) return payload
		const name = asString(payload.name) ?? type
		const ids = isContinuationTool(name) ? toolIdentifiers(toolCallInput(payload, type)) : undefined
		const input = type === 'custom_tool_call' && name.toLowerCase() === 'exec' ? toolCallInput(payload, type) : ids && { session_id: ids.sessionId, cell_id: ids.cellId }
		return { type, name, call_id: payload.call_id, id: payload.id, [type === 'local_shell_call' ? 'action' : 'arguments']: input }
	}
	if (isResponseToolOutputType(type) || type === 'tool_search_output') {
		const value = toolResultValue(payload)
		const { status, exitCode, sessionId, cellId, output } = parseToolResult(value)
		const duration = recordedDurationMs(value, output)
		const result = {
			...(detail && { output: processOutputPreview(output) }),
			status, is_error: status === 'failed', exit_code: exitCode, session_id: sessionId, cell_id: cellId,
			wall_time_seconds: duration === undefined ? undefined : duration / 1000
		}
		return { type, call_id: payload.call_id, id: payload.id, result }
	}
	if (type === 'web_search_call') return { type, ...(detail && { action: payload.action }), status: parseToolResult(payload).status }
	return { type, role: asString(payload.role) }
}

function projectRecord(record: CodexRecord, detail: boolean): CodexRecord {
	// Detach projected strings from the backing JSON line, including large snapshots.
	return structuredClone({ type: record.type, timestamp: record.timestamp, payload: auditPayload(record, detail) })
}

export const projectSummaryRecord = (record: CodexRecord) => projectRecord(record, false)
export const projectDetailRecord = (record: CodexRecord) => projectRecord(record, true)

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
	const activity = buildSessionActivity(envelopes, tokenUsage, performance)

	return summarizeSession(key, relativePath, {
		source: { ...source, recordCount: envelopes.length },
		meta: collected.meta,
		tokenUsage,
		activity,
		performance,
		diagnostics
	})
}
