import type { PerformanceMetrics, TurnPerformance } from './types'

function elapsed(start?: string, end?: string) {
	return start && end ? Date.parse(end) - Date.parse(start) : NaN
}

export function summarizePerformance(turns: TurnPerformance[]): PerformanceMetrics {
	const latencies: number[] = []
	let totalLatency = 0
	let completedTurnCount = 0
	let totalDuration = 0
	let completedOutput = 0
	let requestCount = 0
	let outputTokens = 0
	for (const turn of turns) {
		requestCount += turn.requestCount
		outputTokens += turn.outputTokens
		const latency = turn.firstResponseLatencyMs ?? elapsed(turn.startedAt, turn.firstResponseAt)
		if (latency >= 0) {
			latencies.push(latency)
			totalLatency += latency
		}
		const duration = turn.durationMs && turn.durationMs > 0 ? turn.durationMs : elapsed(turn.startedAt, turn.endedAt)
		if (duration > 0) {
			completedTurnCount++
			totalDuration += duration
			completedOutput += turn.outputTokens
		}
	}
	latencies.sort((a, b) => a - b)
	const percentile = (p: number) => latencies[Math.ceil(latencies.length * p) - 1]
	return {
		turnCount: turns.length,
		firstResponseCount: latencies.length,
		completedTurnCount,
		requestCount,
		outputTokens,
		firstResponseAverageMs: latencies.length ? totalLatency / latencies.length : undefined,
		firstResponseP50Ms: percentile(0.5),
		firstResponseP95Ms: percentile(0.95),
		averageTurnDurationMs: completedTurnCount ? totalDuration / completedTurnCount : undefined,
		outputTokensPerSecond: totalDuration && completedOutput ? completedOutput / (totalDuration / 1000) : undefined
	}
}
