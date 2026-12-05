import { describe, expect, it } from 'vitest'
import { convertAmount, isRateTable } from '../../src/lib/exchange-rates'

describe('currency conversion', () => {
	const table = { result: 'success', base_code: 'USD', time_last_update_unix: 100, time_next_update_unix: 200, rates: { USD: 1, CNY: 7, JPY: 140 } }
	it('checks a complete USD-based snapshot before it is used', () => {
		expect(isRateTable(table)).toBe(true)
		expect(isRateTable({ ...table, base_code: 'EUR' })).toBe(false)
		expect(isRateTable({ ...table, rates: { ...table.rates, JPY: 0 } })).toBe(false)
		expect(isRateTable({ ...table, time_next_update_unix: 90 })).toBe(false)
	})
	it('converts without rounding the intermediate rate and distinguishes empty from zero', () => {
		expect(convertAmount('100', table.rates.JPY / table.rates.CNY)).toBe(2000)
		expect(convertAmount('.25', 7)).toBe(1.75)
		expect(convertAmount('0', 7)).toBe(0)
		for (const value of ['', ' ', '-', '1.2.3', '1e999']) expect(convertAmount(value, 7)).toBeNull()
	})
})
