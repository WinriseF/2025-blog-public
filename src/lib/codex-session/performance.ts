import type { PerformanceMetrics, TurnPerformance } from './types'

function timestampMs(value?: string) {
	if (!value) return
	const time = new Date(value).getTime()
	return Number.isFinite(time) ? time : undefined
}

function percentile(values: number[], percentileValue: number) {
	if (!values.length) return
	const sorted = [...values].sort((left, right) => left - right)
	return sorted[Math.max(Math.ceil(sorted.length * percentileValue) - 1, 0)]
}

export function summarizePerformance(turns: TurnPerformance[]): PerformanceMetrics {
	const firstResponses = turns.flatMap(turn => {
		if (turn.firstResponseLatencyMs !== undefined) return [turn.firstResponseLatencyMs]
		const start = timestampMs(turn.startedAt)
		const response = timestampMs(turn.firstResponseAt)
		return start !== undefined && response !== undefined && response >= start ? [response - start] : []
	})
	const completedTurns = turns.flatMap(turn => {
		if (turn.durationMs !== undefined && turn.durationMs > 0) return [{ duration: turn.durationMs, outputTokens: turn.outputTokens }]
		const start = timestampMs(turn.startedAt)
		const end = timestampMs(turn.endedAt)
		return start !== undefined && end !== undefined && end > start ? [{ duration: end - start, outputTokens: turn.outputTokens }] : []
	})
	const totalDuration = completedTurns.reduce((sum, turn) => sum + turn.duration, 0)
	const completedOutputTokens = completedTurns.reduce((sum, turn) => sum + turn.outputTokens, 0)
	const outputTokens = turns.reduce((sum, turn) => sum + turn.outputTokens, 0)

	return {
		turnCount: turns.length,
		firstResponseCount: firstResponses.length,
		completedTurnCount: completedTurns.length,
		requestCount: turns.reduce((sum, turn) => sum + turn.requestCount, 0),
		outputTokens,
		firstResponseAverageMs: firstResponses.length ? firstResponses.reduce((sum, value) => sum + value, 0) / firstResponses.length : undefined,
		firstResponseP50Ms: percentile(firstResponses, 0.5),
		firstResponseP95Ms: percentile(firstResponses, 0.95),
		averageTurnDurationMs: completedTurns.length ? totalDuration / completedTurns.length : undefined,
		outputTokensPerSecond: totalDuration && completedOutputTokens ? completedOutputTokens / (totalDuration / 1000) : undefined
	}
}
