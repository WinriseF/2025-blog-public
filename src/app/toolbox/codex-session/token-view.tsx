'use client'

import type { tokenMetrics } from '@winrisef/codex-session/analytics'
import dynamic from 'next/dynamic'
import type { ApiCostEstimate } from '@winrisef/codex-session/audit'
import type { PerformanceMetrics, SessionTokenUsage } from '@/lib/codex-session/types'
import type { DetailSelection } from './detail-panel'
import { ApiCostView } from './api-cost-view'
import { formatCompactNumber, formatDate, formatNumber, formatPercent } from './format'
import { MetricLabel } from './metric-help'
import { PerformanceStats } from './performance-stats'

const TokenChart = dynamic(() => import('./token-chart'), { ssr: false, loading: () => <div className='text-secondary flex h-72 items-center justify-center text-xs'>正在加载图表...</div> })

type Props = {
	metrics: ReturnType<typeof tokenMetrics>
	usage: SessionTokenUsage
	inferredModels: ReadonlyMap<number, string>
	performance: PerformanceMetrics
	cost?: ApiCostEstimate
	onSelect: (selection: DetailSelection) => void
}

export function TokenView({ usage, metrics, inferredModels, performance, cost, onSelect }: Props) {
	if (usage.status === 'missing') return <div className='space-y-5'>
		<PerformanceStats metrics={performance} />
		<div className='text-secondary flex min-h-48 items-center justify-center border-y border-border px-5 text-center'>未记录 Token 用量</div>
	</div>

	const { conflict, steps, total, requests, average, peak, contextWindow, cacheRate, contextRate, reasoningRate, inferred, inferredTokens } = metrics
	const listedSamples = usage.samples.slice(-200)
	const select = (value: SessionTokenUsage['samples'][number]) => onSelect({ type: 'token', value, inferredModel: inferredModels.get(value.sequence) })
	const stats: Array<{ label: string; value: string; help?: string }> = [
		{ label: conflict ? '步骤合计' : usage.totalSource === 'samples' ? usage.complete === false ? '已记录步骤' : '步骤重建总量' : '累计总量', value: total ? formatCompactNumber(total.total) : '不可用', help: conflict || usage.totalSource === 'samples' ? '按去重后的模型步骤用量相加。' : 'Session 记录的累计 Input 与 Output Token。' },
		{ label: 'Input', value: total ? formatNumber(total.input) : '不可用' },
		{ label: 'Output', value: total ? formatNumber(total.output) : '不可用', help: '模型产生的全部 Output Token，包含 Reasoning、可见回复和工具调用参数。' },
		{ label: '推理 Token / Output', value: formatPercent(reasoningRate), help: 'Reasoning Output Token 占全部 Output Token 的比例；工具调用参数不属于推理 Token。' },
		{ label: '缓存率', value: total ? `${cacheRate.toFixed(1)}%` : '不可用', help: 'Cached Input Token 占全部 Input Token 的比例。' },
		{ label: '模型步骤', value: formatNumber(requests), help: '两种日志格式去重后的用量样本数，近似模型生成一次结果的次数；一个用户回合通常包含多个步骤。' },
		{ label: '步骤平均', value: formatNumber(average), help: '所有有效模型步骤的平均 Total Token。' },
		{ label: '步骤峰值', value: formatNumber(peak), help: '单个有效模型步骤记录到的最高 Total Token。' }
	]

	return (
		<div className='space-y-5'>
			{conflict && <p className='text-xs text-amber-600'>日志累计 {formatNumber(usage.total?.total)} Token 低于已记录的步骤合计 {formatNumber(steps)}，采用后者。</p>}
			{!requests && <p className='text-secondary text-xs'>缺少步骤明细，无法计算平均值和峰值。</p>}
			{usage.status === 'invalid' && <div className='border-l-2 border-rose-400 bg-rose-400/5 px-4 py-3 text-xs leading-5 text-rose-500'>累计 Token 回退，步骤不足，无法重建总量。</div>}
			{!conflict && usage.totalSource === 'samples' && usage.complete === false && <div className='border-l-2 border-amber-400 bg-amber-400/5 px-4 py-3 text-xs leading-5 text-amber-700'>部分步骤缺失，合计可能偏低。</div>}

			<div className='grid grid-cols-2 border-y border-border sm:grid-cols-4 xl:grid-cols-8'>
				{stats.map((item, index) => <div key={item.label} className={`min-w-0 px-3 py-3 ${index > 0 ? 'lg:border-l lg:border-border' : ''}`}>
					<p className='text-secondary text-[10px]'><MetricLabel label={item.label} help={item.help} /></p>
					<p className='mt-1 truncate text-base font-semibold' title={index === 0 ? formatNumber(total?.total) : undefined}>{item.value}</p>
				</div>)}
			</div>
			{inferred.length > 0 && (
				<details className='text-secondary text-xs'>
					<summary className='cursor-pointer'>
						上下文压缩 · {formatNumber(inferred.length)} 步按回合推断模型 · {formatNumber(inferredTokens)} Token
					</summary>
					<p className='my-2'>推断步骤已计入总量，按未知模型归类，不参与计价。</p>
					<div className='max-h-52 overflow-auto'>
						{inferred.map(sample => (
							<button key={sample.id} type='button' className='hover:bg-background/25 flex w-full items-center gap-3 border-t border-border py-2 text-left' onClick={() => select(sample)}>
								<span>L{sample.sourceRef.line}</span>
								<span className='text-primary truncate'>{inferredModels.get(sample.sequence)}（推断）</span>
								<span className='ml-auto whitespace-nowrap'>{formatNumber(sample.total)} Token</span>
							</button>
						))}
					</div>
				</details>
			)}
			{usage.pricingConflict && <p className='text-secondary text-xs'>用量记录存在冲突，无法估算费用。</p>}
			{!cost && !usage.pricingConflict && usage.samples.some(sample => sample.responseOnly && !sample.model) && <p className='text-secondary text-xs'>部分响应缺少模型信息，无法估算费用。</p>}
			{cost && <ApiCostView estimate={cost} />}
			<PerformanceStats metrics={performance} />

			{total && <div className='grid gap-3 text-xs md:grid-cols-2'>
				<div className='border-l-2 border-brand bg-background/20 px-4 py-3'>Fresh input {formatNumber(total.freshInput)} · Cached {formatNumber(total.cachedInput)} · Cache write {formatNumber(total.cacheWriteInput)}</div>
				<div className='border-l-2 border-amber-400 bg-background/20 px-4 py-3'>Reasoning output {formatNumber(total.reasoningOutput)}（已含在 Output 中）</div>
			</div>}

			{contextRate !== undefined && contextWindow && <div className='border-y border-border py-4'>
				<div className='flex justify-between gap-3 text-xs'><span>单次峰值 / 上下文窗口</span><span>{formatNumber(peak)} / {formatNumber(contextWindow)}</span></div>
				<div className='mt-3 h-2 overflow-hidden rounded-full bg-border/50'><div className='bg-brand h-full rounded-full' style={{ width: `${contextRate}%` }} /></div>
			</div>}

			<div className='border-y border-border py-3'>
				<div className='mb-2 flex items-center justify-between px-1'><h3 className='font-semibold'>模型步骤走势</h3><span className='text-secondary text-xs'>{formatNumber(requests)} 个有效样本</span></div>
				<TokenChart samples={usage.samples} />
			</div>

			<div className='max-h-72 overflow-auto border-t border-border pr-1'>
				{usage.samples.length > listedSamples.length && <p className='text-secondary px-1 pb-1 text-xs'>最近 {formatNumber(listedSamples.length)} 步{usage.samples.length > 1000 && ' · 图表按区间采样'}</p>}
				{listedSamples.map((sample, offset) => {
					const index = usage.samples.length - listedSamples.length + offset + 1
					return <button key={sample.id} type='button' onClick={() => select(sample)} className='hover:bg-background/25 grid w-full grid-cols-[auto_repeat(4,minmax(0,1fr))] gap-3 border-b border-border px-3 py-3 text-left text-xs transition-colors max-sm:grid-cols-2'>
						<span className='font-medium'>#{index}</span>
						<span>fresh {formatNumber(sample.freshInput)}</span>
						<span>cached {formatNumber(sample.cachedInput)}</span>
						<span>output {formatNumber(sample.output)}</span>
						<span className='text-secondary truncate'>{formatDate(sample.timestamp)}</span>
					</button>
				})}
			</div>
		</div>
	)
}
