import { estimateApiCost, recordPayload, type RecordEnvelope, parse, detail } from './fixtures'
import { describe, expect, it } from 'vitest'

function tokenRecord(sequence: number, total: number, input = 100, cached = 20): RecordEnvelope {
	return {
		sequence,
		sourceRef: { line: sequence, byteStart: sequence * 10, byteEnd: sequence * 10 + 9 },
		record: {
			timestamp: `2026-01-01T00:00:0${sequence}.000Z`,
			type: 'event_msg',
			payload: {
				type: 'token_count',
				info: {
					total_token_usage: {
						input_tokens: input,
						cached_input_tokens: cached,
						output_tokens: total - input,
						reasoning_output_tokens: 5,
						total_tokens: total
					},
					last_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: total - input, reasoning_output_tokens: 5, total_tokens: total },
					model_context_window: 1000
				}
			}
		}
	}
}

describe('buildTokenUsage', () => {
	it('使用最后一条累计值并正确拆分缓存', async () => {
		const { tokenUsage: usage, diagnostics } = await parse([tokenRecord(1, 120), tokenRecord(2, 180, 140, 40)])
		expect(usage.status).toBe('available')
		expect(usage.total).toMatchObject({ total: 180, input: 140, freshInput: 100, cachedInput: 40 })
		expect(usage.samples).toHaveLength(2)
	})

	it('累计值下降时按模型步骤重建总量', async () => {
		const { tokenUsage: usage, diagnostics } = await parse([tokenRecord(1, 180, 140), tokenRecord(2, 120)])
		expect(usage.status).toBe('available')
		expect(usage.totalSource).toBe('samples')
		expect(usage.total?.total).toBe(300)
		expect(diagnostics.some(item => item.code === 'TOKEN_TOTAL_DECREASED')).toBe(true)
	})

	it('缺失记录不显示零，并保留继承范围标记', async () => {
		const usage = (await detail([{ type: 'session_meta', payload: { forked_from_id: 'parent' } }])).tokenUsage
		expect(usage).toMatchObject({ status: 'missing', scope: 'possibly-inherited' })
	})

	it('把请求样本关联到当时的 turn、目录和模型', async () => {
		const context: RecordEnvelope = {
			sequence: 1,
			sourceRef: { line: 1, byteStart: 0, byteEnd: 10 },
			record: { type: 'turn_context', payload: { turn_id: 'turn-1', cwd: 'C:\\project-a', model: 'gpt-test' } }
		}
		const usage = (await parse([context, tokenRecord(2, 120)])).tokenUsage
		expect(usage.samples[0]).toMatchObject({ turnId: 'turn-1', cwd: 'C:\\project-a', model: 'gpt-test' })
	})
})

it('新旧镜像只算一份，重复响应 ID 去重，独立响应保留，累计量不与步骤相加', async () => {
	const old = tokenRecord(3, 120)
	const last = recordPayload(old.record!).info as { last_token_usage: Record<string, number> }
	const response = (sequence: number, id: string, usage: Record<string, number>, turn_id = 't'): RecordEnvelope => ({
		sequence,
		sourceRef: { line: sequence, byteStart: sequence, byteEnd: sequence + 1 },
		record: { type: 'token_usage_record', payload: { response_id: id, turn_id, usage } }
	})
	const first = response(2, 'first', last.last_token_usage)
	const other = response(5, 'compaction', { total_tokens: 30, input_tokens: 30 })
	const context = { ...old, sequence: 1, record: { type: 'turn_context', payload: { turn_id: 't', model: 'gpt-6.1-sol', cwd: '/a' } } }
	const records = [context, first, old, { ...first, sequence: 4 }, other]
	const result = (await parse(records)).tokenUsage
	expect(result.samples.map(s => [s.sequence, s.total, s.model])).toEqual([
		[3, 120, 'gpt-6.1-sol'],
		[5, 30, undefined]
	])
	expect(result.total?.total).toBe(150)
	expect(estimateApiCost(result, 'gpt-6.1-sol')).toBeUndefined()
	expect((await parse([other])).tokenUsage.total?.total).toBe(30)
	expect((await parse([context, old, response(4, 'late', last.last_token_usage)])).tokenUsage.samples).toHaveLength(1)
	expect((await parse([context, old, response(4, 'other-turn', last.last_token_usage, 'different')])).tokenUsage.samples).toHaveLength(2)
	const second = response(6, 'another', last.last_token_usage)
	expect((await parse([...records, second])).tokenUsage.samples).toHaveLength(3)
})
