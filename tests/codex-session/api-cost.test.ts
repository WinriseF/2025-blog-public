import { describe, expect, it } from 'vitest'
import { estimateApiCost } from './fixtures'
import type { SessionTokenUsage, TokenUsageSample, TokenUsageNumbers } from '../../src/lib/codex-session/types'

function sample(index: number, model: string, input: number, cachedInput: number, cacheWriteInput: number, output: number): TokenUsageSample {
	return {
		id: `sample-${index}`,
		sequence: index,
		sourceRef: { line: index, byteStart: 0, byteEnd: 1 },
		model,
		input,
		freshInput: input - cachedInput,
		cachedInput,
		cacheWriteInput,
		output,
		reasoningOutput: output / 2,
		total: input + output
	}
}

function usage(samples: TokenUsageSample[]): SessionTokenUsage {
	const total = samples.reduce<TokenUsageNumbers>(
		(sum, item) => ({
			input: sum.input + item.input,
			freshInput: sum.freshInput + item.freshInput,
			cachedInput: sum.cachedInput + item.cachedInput,
			cacheWriteInput: sum.cacheWriteInput + item.cacheWriteInput,
			output: sum.output + item.output,
			reasoningOutput: sum.reasoningOutput + item.reasoningOutput,
			total: sum.total + item.total
		}),
		{ input: 0, freshInput: 0, cachedInput: 0, cacheWriteInput: 0, output: 0, reasoningOutput: 0, total: 0 }
	)
	return { status: 'available', scope: 'session', total, samples }
}

describe('estimateApiCost', () => {
	it('分别计价普通、缓存、写入和 Output，并在长上下文步骤切换单价', () => {
		const result = estimateApiCost(usage([sample(1, 'gpt-6-sol', 200_000, 140_000, 20_000, 10_000), sample(2, 'gpt-6-sol', 300_000, 0, 0, 10_000)]))
		expect(result?.steps[0].cost).toBeCloseTo(0.258)
		expect(result?.steps[1].cost).toBeCloseTo(1.35)
		expect(result?.total).toBeCloseTo(1.608)
	})

	it.each([
		['gpt-6.3-astra', 1.12, 2.040016],
		['gpt-6.2-astra', 1.12, 2.040016],
		['gpt-6.2-sol', 0.28, 0.510004],
		['gpt-6.1-terra', 0.14, 0.255002],
		['gpt-5.6-sol', 0.8, 1.45001],
		['gpt-5.6', 0.8, 1.45001]
	] as const)('%s 在 272,000 和 272,001 个输入 Token 时按对应档位计价', (model, shortCost, longCost) => {
		const result = estimateApiCost(usage([sample(1, model, 272_000, 200_000, 32_000, 10_000), sample(2, model, 272_001, 200_000, 32_000, 10_000)]))
		expect(result?.steps[0].cost).toBeCloseTo(shortCost, 8)
		expect(result?.steps[1].cost).toBeCloseTo(longCost, 8)
	})

	it('gpt-5.6 别名使用当前 Sol 标准输入价格', () => {
		const result = estimateApiCost(usage([sample(1, 'gpt-5.6', 100_000, 0, 0, 0)]))
		expect(result?.total).toBeCloseTo(0.5, 8)
	})

	it.each([
		['gpt-5-codex', 0.28],
		['gpt-5.1-codex-mini', 0.056],
		['codex-mini-latest', 0.225]
	] as const)('旧会话 %s 按普通输入价计缓存写入', (model, cost) => {
		expect(estimateApiCost(usage([sample(1, model, 100_000, 40_000, 10_000, 20_000)]))?.total).toBeCloseTo(cost, 8)
	})

	it.each([
		['gpt-5.5', 'gpt-5.5-2026-04-23'],
		['gpt-5.4', 'gpt-5.4-2026-03-05'],
		['gpt-5.4-mini', 'gpt-5.4-mini-2026-03-17'],
		['gpt-4.1', 'gpt-4.1-2025-04-14']
	])('%s 的官方快照沿用同一费率', (model, snapshot) => {
		const cost = (name: string) => estimateApiCost(usage([sample(1, name, 300_000, 60_000, 0, 500)]))?.total
		expect(cost(model)).toBeGreaterThan(0)
		expect(cost(snapshot)).toBe(cost(model))
	})

	it.each([
		['gpt-5.4-nano', '2026-03-17', 0.0378],
		['gpt-5.2', '2025-12-11', 0.392],
		['gpt-5.1', '2025-11-13', 0.28],
		['gpt-5', '2025-08-07', 0.28],
		['gpt-5-mini', '2025-08-07', 0.056],
		['gpt-5-nano', '2025-08-07', 0.0112],
		['gpt-4.1-mini', '2025-04-14', 0.06],
		['gpt-4.1-nano', '2025-04-14', 0.015],
		['gpt-4o', '2024-08-06', 0.4],
		['gpt-4o-mini', '2024-07-18', 0.024]
	] as const)('历史会话 %s 与对应快照按同一参考价估算', (model, date, expected) => {
		for (const id of [model, model + '-' + date]) {
			expect(estimateApiCost(usage([sample(1, id, 100_000, 40_000, 10_000, 20_000)]))?.total).toBeCloseTo(expected, 8)
		}
	})

	it('型号缺价或逐步样本不完整时不显示估算', () => {
		expect(estimateApiCost(usage([sample(1, 'unknown-model', 100, 0, 0, 10)]))).toBeUndefined()
		const incomplete = usage([sample(1, 'gpt-6-sol', 100, 0, 0, 10)])
		incomplete.total = { ...incomplete.total!, input: 101 }
		expect(estimateApiCost(incomplete)).toBeUndefined()
	})
})
