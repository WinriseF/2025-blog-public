import { asNumber, asObject, asString, payloadType, recordPayload, tokenUsageSchema, type RecordEnvelope } from './record-utils'
import type { ParseDiagnostic, SessionTokenUsage, TokenUsageNumbers, TokenUsageSample } from './types'

function mapUsage(value: unknown): TokenUsageNumbers | undefined {
	const parsed = tokenUsageSchema.safeParse(value)
	if (!parsed.success) return
	const input = parsed.data.input_tokens ?? 0
	const cachedInput = parsed.data.cached_input_tokens ?? 0
	return {
		input,
		freshInput: Math.max(input - cachedInput, 0),
		cachedInput,
		cacheWriteInput: parsed.data.cache_write_input_tokens ?? 0,
		output: parsed.data.output_tokens ?? 0,
		reasoningOutput: parsed.data.reasoning_output_tokens ?? 0,
		total: parsed.data.total_tokens
	}
}

export function buildTokenUsage(records: RecordEnvelope[], possiblyInherited: boolean, diagnostics: ParseDiagnostic[]): SessionTokenUsage {
	const legacy: TokenUsageSample[] = []
	const responses: TokenUsageSample[] = []
	const responseIds = new Set<string>()
	let threadTotal: TokenUsageNumbers | undefined
	let latestTotal: TokenUsageNumbers | undefined
	let contextWindow: number | undefined
	let previousTotal: number | undefined
	let decreased = false
	let complete = true
	let currentTurnId: string | undefined
	let currentCwd: string | undefined
	let currentModel: string | undefined

	for (const envelope of records) {
		const record = envelope.record
		if (!record) continue
		const payload = recordPayload(record)
		if (record.type === 'session_meta') {
			currentCwd = asString(payload.cwd) ?? currentCwd
			currentModel = asString(payload.model) ?? currentModel
		}
		else if (record.type === 'turn_context') {
			currentTurnId = asString(payload.turn_id) ?? currentTurnId
			currentCwd = asString(payload.cwd) ?? currentCwd
			currentModel = asString(payload.model) ?? currentModel
		}
		if (record.type === 'event_msg' && payload.type === 'task_started') currentTurnId = asString(payload.turn_id) ?? currentTurnId
		if (record.type === 'token_usage_record') {
			const usage = mapUsage(payload.usage)
			if (!usage) {
				complete = false
				diagnostics.push({ id: `diagnostic-response-usage-${envelope.sequence}`, severity: 'warning', code: 'TOKEN_SAMPLE_MALFORMED', message: '响应缺少有效的 Token 用量', sourceRef: envelope.sourceRef })
				continue
			}
			const responseId = asString(payload.response_id)
			if (responseId && responseIds.has(responseId)) continue
			if (responseId) responseIds.add(responseId)
			threadTotal = mapUsage(payload.thread_token_usage)
			const turnId = asString(payload.turn_id) ?? currentTurnId
			responses.push({
				...usage, id: `token-${envelope.sequence}`, sequence: envelope.sequence, sourceRef: envelope.sourceRef,
				timestamp: record.timestamp, turnId, cwd: turnId === currentTurnId ? currentCwd : undefined,
				model: asString(payload.model), responseOnly: true
			})
			continue
		}
		if (record.type !== 'event_msg' || payloadType(record) !== 'token_count') continue
		const info = asObject(payload.info)
		if (!info) continue
		contextWindow = asNumber(info.model_context_window) ?? contextWindow

		const total = mapUsage(info.total_token_usage)
		if (!total) {
			complete = false
			diagnostics.push({
				id: `diagnostic-token-shape-${envelope.sequence}`,
				severity: 'warning',
				code: 'TOKEN_USAGE_MALFORMED',
				message: '跳过了一条字段不完整的累计 Token 记录',
				sourceRef: envelope.sourceRef
			})
			continue
		}
		if (previousTotal !== undefined && total.total < previousTotal) {
			decreased = true
			diagnostics.push({
				id: `diagnostic-token-reset-${envelope.sequence}`,
				severity: 'info',
				code: 'TOKEN_TOTAL_DECREASED',
				message: `累计 Token 从 ${previousTotal} 降至 ${total.total}，改用模型步骤用量重建总量`,
				sourceRef: envelope.sourceRef
			})
		}

		const advanced = previousTotal !== total.total
		previousTotal = total.total
		latestTotal = total
		const rawLast = info.last_token_usage
		const last = advanced ? mapUsage(rawLast) : undefined
		if (advanced && !last) complete = false
		if (advanced && rawLast != null && !last) {
			diagnostics.push({
				id: `diagnostic-token-sample-shape-${envelope.sequence}`,
				severity: 'warning',
				code: 'TOKEN_SAMPLE_MALFORMED',
				message: '跳过了一条字段不完整的请求级 Token 记录',
				sourceRef: envelope.sourceRef
			})
		}
		if (last) {
			legacy.push({
				...last,
				id: `token-${envelope.sequence}`,
				sequence: envelope.sequence,
				timestamp: record.timestamp,
				turnId: currentTurnId,
				cwd: currentCwd,
				model: currentModel,
				contextWindow: asNumber(info.model_context_window),
				sourceRef: envelope.sourceRef
			})
		}
	}

	// Each response can account for at most one legacy step. Match all counters
	// within a turn, allowing the two formats to arrive in either order.
	const signature = (sample: TokenUsageSample) => JSON.stringify([
		sample.turnId, sample.input, sample.cachedInput, sample.cacheWriteInput, sample.output, sample.reasoningOutput, sample.total
	])
	const mirrors = new Map<string, TokenUsageSample[]>()
	for (let index = legacy.length - 1; responses.length && index >= 0; index--) {
		const sample = legacy[index]
		const key = signature(sample)
		const group = mirrors.get(key)
		if (group) group.push(sample)
		else mirrors.set(key, [sample])
	}
	const samples = [...legacy]
	let paired = 0
	for (const response of responses) {
		const mirror = mirrors.get(signature(response))?.pop()
		if (mirror) {
			paired++
			mirror.model = response.model ?? mirror.model
		} else samples.push(response)
	}
	if (samples.length > legacy.length) samples.sort((a, b) => a.sequence - b.sequence)
	const sampleTotal = samples.reduce<TokenUsageNumbers>((sum, sample) => ({
		input: sum.input + sample.input,
		freshInput: sum.freshInput + sample.freshInput,
		cachedInput: sum.cachedInput + sample.cachedInput,
		cacheWriteInput: sum.cacheWriteInput + sample.cacheWriteInput,
		output: sum.output + sample.output,
		reasoningOutput: sum.reasoningOutput + sample.reasoningOutput,
		total: sum.total + sample.total
	}), { input: 0, freshInput: 0, cachedInput: 0, cacheWriteInput: 0, output: 0, reasoningOutput: 0, total: 0 })
	// Use a thread counter only when its response stream covers the legacy
	// steps. A truncated rollout can legitimately start with a nonzero prefix.
	const hasResponses = responses.length > 0
	const useThread = hasResponses && paired === legacy.length && threadTotal && threadTotal.total >= sampleTotal.total
		&& (!latestTotal || threadTotal.total >= latestTotal.total || decreased)
	const cumulative = useThread ? threadTotal : decreased ? undefined : latestTotal
	const rebuild = !cumulative || (hasResponses && sampleTotal.total > cumulative.total)
	const total = rebuild && samples.length ? sampleTotal : cumulative
	return {
		status: total ? 'available' : decreased ? 'invalid' : 'missing',
		scope: possiblyInherited ? 'possibly-inherited' : 'session',
		total,
		totalSource: rebuild && samples.length ? 'samples' : 'cumulative',
		complete,
		contextWindow,
		samples
	}
}
