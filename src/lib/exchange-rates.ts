const endpoint = 'https://open.er-api.com/v6/latest/USD'
const cacheKey = 'toolbox:currency:usd-rates'

export type RateTable = {
	result: 'success'
	base_code: 'USD'
	time_last_update_unix: number
	time_next_update_unix: number
	rates: Record<string, number>
}

export function isRateTable(value: unknown): value is RateTable {
	if (!value || typeof value !== 'object') return false
	const table = value as Partial<RateTable>
	return table.result === 'success' && table.base_code === 'USD' &&
		typeof table.time_last_update_unix === 'number' && table.time_last_update_unix > 0 &&
		typeof table.time_next_update_unix === 'number' && table.time_next_update_unix > table.time_last_update_unix &&
		table.rates?.USD === 1 && table.rates.CNY > 0 &&
		Object.entries(table.rates).every(([code, rate]) => /^[A-Z]{3}$/.test(code) && Number.isFinite(rate) && rate > 0)
}

export function cachedRates(): RateTable | null {
	try {
		const table: unknown = JSON.parse(localStorage.getItem(cacheKey) ?? 'null')
		return isRateTable(table) ? table : null
	} catch { return null }
}

export async function fetchRates(signal: AbortSignal): Promise<RateTable> {
	const response = await fetch(endpoint, { signal, cache: 'no-store', credentials: 'omit' })
	if (!response.ok) throw new Error('汇率请求失败')
	const table: unknown = await response.json()
	if (!isRateTable(table)) throw new Error('汇率数据无效')
	try { localStorage.setItem(cacheKey, JSON.stringify(table)) } catch { /* Conversion also works without browser storage. */ }
	return table
}

export function convertAmount(input: string, unitRate: number): number | null {
	if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(input.trim())) return null
	const result = Number(input) * unitRate
	return Number.isFinite(result) ? result : null
}
