'use client'

import { useEffect, useMemo, useState } from 'react'
import { ArrowLeftRight, CalendarDays, ChevronDown } from 'lucide-react'
import { cachedRates, convertAmount, fetchRates, type RateTable } from '@/lib/exchange-rates'

const common = ['CNY', 'USD', 'HKD', 'TWD', 'JPY', 'KRW', 'EUR', 'GBP']
const names = new Intl.DisplayNames('zh-CN', { type: 'currency' })
const unitFormat = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 7 })

export function CurrencyTool() {
	const [amount, setAmount] = useState('100')
	const [from, setFrom] = useState('USD')
	const [to, setTo] = useState('CNY')
	const [table, setTable] = useState<RateTable | null>(null)
	const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
	const [revision, setRevision] = useState(0)

	useEffect(() => {
		const controller = new AbortController()
		const cached = cachedRates()
		if (cached) setTable(cached)
		let updateTimer: ReturnType<typeof setTimeout>
		async function load() {
			setStatus('loading')
			try {
				const latest = cached && cached.time_next_update_unix * 1000 > Date.now()
					? cached : await fetchRates(controller.signal)
				if (controller.signal.aborted) return
				setTable(latest)
				setStatus('ready')
				const delay = latest.time_next_update_unix * 1000 - Date.now()
				if (delay > 0) updateTimer = setTimeout(() => setRevision(n => n + 1), delay)
			} catch {
				if (!controller.signal.aborted) setStatus('error')
			}
		}
		void load()
		return () => { controller.abort(); clearTimeout(updateTimer) }
	}, [revision])

	const options = useMemo(() => {
		const codes = Object.keys(table?.rates ?? {})
		const others = codes.filter(code => !common.includes(code)).sort((a, b) => names.of(a)!.localeCompare(names.of(b)!, 'zh-CN'))
		return [...common.filter(code => !table || table.rates[code]), ...others].map(code =>
			<option key={code} value={code}>{names.of(code)} ({code})</option>)
	}, [table])
	const source = table && !table.rates[from] ? 'USD' : from
	const target = table && !table.rates[to] ? 'CNY' : to
	const unit = table ? table.rates[target] / table.rates[source] : null
	const converted = unit === null ? null : convertAmount(amount, unit)
	const invalid = !!amount.trim() && unit !== null && converted === null

	const formatted = converted === null ? null : new Intl.NumberFormat('zh-CN', {
		style: 'currency', currency: target, currencyDisplay: 'code',
	}).formatToParts(converted).filter(part => part.type !== 'currency' && part.type !== 'literal').map(part => part.value).join('')

	function picker(label: string, value: string, change: (code: string) => void) {
		return <div className='border-border bg-article relative inline-flex max-w-full items-center gap-2 rounded-full border px-3 py-2 has-focus-visible:outline-2 has-focus-visible:outline-brand'>
			<span aria-hidden='true' className='text-primary font-semibold'>{value}</span>
			<span aria-hidden='true' className='text-primary/80 truncate'>{names.of(value)}</span>
			<ChevronDown aria-hidden='true' size={15} className='text-secondary shrink-0' />
			<select aria-label={label} className='absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-wait'
				value={value} disabled={!table} onChange={event => change(event.target.value)}>{options}</select>
		</div>
	}

	return (
		<section>
			<header className='mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2'>
				<h1 className='text-primary text-2xl font-semibold tracking-tight'>汇率换算</h1>
				{table && <span className='text-secondary inline-flex items-center gap-1.5 text-xs'>
					<CalendarDays aria-hidden='true' size={14} /> 汇率日期 {new Date(table.time_last_update_unix * 1000).toLocaleDateString('zh-CN', { timeZone: 'UTC' })} UTC
				</span>}
			</header>
			<div className='border-border grid overflow-hidden rounded-2xl border sm:grid-cols-2'>
				<div className='relative min-w-0 p-5 sm:px-7 sm:py-6'>
					<label htmlFor='currency-amount' className='text-primary/75 block text-sm font-medium'>输入金额</label>
					<input id='currency-amount' className='text-primary border-primary/25 hover:border-primary/60 focus:border-brand mt-2 mb-4 block h-12 w-full border-b bg-transparent p-0 text-4xl leading-[3rem] sm:h-15 sm:leading-[3.75rem] font-semibold tracking-tight tabular-nums sm:text-5xl'
						inputMode='decimal' value={amount} aria-invalid={invalid} aria-describedby={invalid ? 'currency-error' : undefined}
						onChange={event => setAmount(event.target.value)} placeholder='0' />
					{picker('来源货币', source, setFrom)}
					{invalid && <p id='currency-error' className='text-primary mt-2 text-sm'>请输入有效的非负金额。</p>}
					<button type='button' aria-label='交换币种' title='交换币种' disabled={!table}
						className='border-border bg-bg text-primary hover:border-brand hover:text-brand focus-visible:outline-brand absolute right-5 bottom-0 z-10 grid size-11 translate-y-1/2 place-items-center rounded-full border shadow-sm transition-colors disabled:opacity-50 sm:top-1/2 sm:right-0 sm:bottom-auto sm:translate-x-1/2 sm:-translate-y-1/2'
						onClick={() => { setFrom(target); setTo(source) }}>
						<ArrowLeftRight size={18} className='max-sm:rotate-90' />
					</button>
				</div>
				<div className='border-border bg-brand/8 min-w-0 border-t p-5 sm:border-t-0 sm:border-l sm:py-6 sm:pr-7 sm:pl-10'>
					<p className='text-primary/75 text-sm font-medium'>换算结果</p>
					<output aria-label='换算结果' className='text-primary mt-2 mb-4 block min-h-12 border-b border-transparent text-4xl leading-[3rem] sm:min-h-15 sm:leading-[3.75rem] font-semibold tracking-tight break-all tabular-nums sm:text-5xl'>
						{formatted === null ? '—' : <><span className='sr-only'>{target} </span>{formatted}</>}
					</output>
					{picker('目标货币', target, setTo)}
				</div>
			</div>
			<footer className='text-secondary mt-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 text-xs'>
				<div role='status' className='flex flex-wrap items-baseline gap-x-2 gap-y-1'>
					{unit !== null && <span className='text-primary/85 text-sm tabular-nums'>1 {source} ≈ {unitFormat.format(unit)} {target}</span>}
					{status === 'loading' && <span>{table ? '正在更新汇率…' : '正在获取汇率…'}</span>}
					{status === 'error' && <><span>{table ? '更新失败，使用缓存汇率' : '暂时无法获取汇率'}</span>
						<button type='button' className='text-brand underline' onClick={() => setRevision(n => n + 1)}>重试</button></>}
				</div>
				<span>每日参考汇率 · <a className='hover:text-primary underline underline-offset-2' href='https://www.exchangerate-api.com'>Rates By Exchange Rate API</a></span>
			</footer>
		</section>
	)
}
