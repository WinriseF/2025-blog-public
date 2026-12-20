import type { TimelineMetrics } from '@winrisef/codex-session'
import type { PerformanceMetrics } from '@/lib/codex-session/types'
import { formatNumber } from './format'
import { MetricLabel } from './metric-help'

function formatMilliseconds(value?: number | null) {
	if (value == null) return '不可用'
	if (value < 1000) return `${Math.round(value)} ms`
	if (value < 60_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)} s`
	if (value < 3_600_000) return `${(value / 60_000).toFixed(1)} 分`
	return `${(value / 3_600_000).toFixed(1)} 小时`
}

export function PerformanceStats({ metrics }: { metrics: PerformanceMetrics | TimelineMetrics['performance'] }) {
	const stats = [
		['首响应 P50', formatMilliseconds(metrics.firstResponseP50Ms)],
		['首响应 P95', formatMilliseconds(metrics.firstResponseP95Ms)],
		['首响应平均', formatMilliseconds(metrics.firstResponseAverageMs)],
		['平均回合耗时', formatMilliseconds(metrics.averageTurnDurationMs)],
		['端到端 Output/s', metrics.outputTokensPerSecond == null ? '不可用' : metrics.outputTokensPerSecond.toFixed(1)],
		['Output / 模型步骤', metrics.requestCount ? formatNumber(Math.round(metrics.outputTokens / metrics.requestCount)) : '不可用']
	]

	return <section className='mt-4 border-y border-border'>
		<div className='flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2'>
			<h2 className='text-xs font-medium'>
				<MetricLabel label='响应性能' help='优先采用日志记录的耗时，缺失时按时间戳计算。端到端速率包含推理、工具执行和等待时间。' />
			</h2>
			<span className='text-secondary text-[10px]'>首响应 {metrics.firstResponseCount} / {metrics.turnCount} 回合</span>
		</div>
		<div className='grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6'>
			{stats.map(([label, value], index) => <div key={label} className={`min-w-0 px-3 py-3 ${index > 0 ? 'xl:border-l xl:border-border' : ''}`}>
				<p className='text-secondary truncate text-[10px]'>{label}</p>
				<p className='mt-1 truncate text-sm font-semibold tabular-nums'>{value}</p>
			</div>)}
		</div>
	</section>
}
