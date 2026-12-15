'use client'

import { useMemo, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { SelectMenu } from '@/components/ui/select-menu'
import { buildCollectionAnalytics, projectLabel } from '@/lib/codex-session/collection'
import { MiB } from '@/lib/codex-session/storage'
import type { SessionBatchFailure, SessionCollectionFilters, SessionSummary } from '@/lib/codex-session/types'
import CollectionTokenChart from './collection-token-chart'
import { formatCompactNumber, formatDurationMs, formatNumber, formatPercent } from './format'
import { MetricLabel } from './metric-help'
import { PerformanceStats } from './performance-stats'
import ProjectChart from './project-token-chart'
import { StorageStats } from './storage-stats'
import { CollectionTimeline } from './collection-timeline'

const filterClass = 'min-w-0 self-end [&_button>span:nth-child(2)]:truncate'
const sizeOptions = [
	{ value: '', label: '全部大小' },
	{ value: 'underMiB', label: '< 1 MiB' },
	...[1, 10, 50, 100, 250, 500, 1024].map(n => ({ value: String(n * MiB), label: n === 1024 ? '≥ 1 GiB' : '≥ ' + n + ' MiB' }))
]

type CollectionDashboardProps = {
	sessions: SessionSummary[]
	failures: SessionBatchFailure[]
	ignoredFiles: number
	onSelect: (session: SessionSummary) => void
	fileActions: ReactNode
	filters: SessionCollectionFilters
	onFiltersChange: (filters: SessionCollectionFilters) => void
}

export function CollectionDashboard({ sessions, failures, ignoredFiles, onSelect, fileActions, filters, onFiltersChange }: CollectionDashboardProps) {
	const { projectOptions, modelOptions } = useMemo(() => {
		const projects = new Set<string>()
		const models = new Set<string>()
		for (const session of sessions) {
			for (const key of session.projectKeys) projects.add(key)
			for (const model of session.meta.models) models.add(model)
			for (const sample of session.tokenUsage.samples) if (sample.model) models.add(sample.model)
		}
		return {
			projectOptions: [{ value: '', label: '全部项目' }, ...[...projects].sort().map(value => ({ value, label: projectLabel(value) }))],
			modelOptions: [{ value: '', label: '全部模型' }, ...[...models].sort().map(value => ({ value, label: value }))]
		}
	}, [sessions])
	const { projectKey, model, fileSize, dateFrom, dateTo } = filters
	const chartAnalytics = useMemo(() => buildCollectionAnalytics(sessions, { projectKey, model, fileSize }), [projectKey, model, fileSize, sessions])
	const analytics = useMemo(() => dateFrom || dateTo ? buildCollectionAnalytics(sessions, { projectKey, model, fileSize, dateFrom, dateTo }) : chartAnalytics,
		[projectKey, model, fileSize, dateFrom, dateTo, sessions, chartAnalytics])
	const issueCount = failures.length + ignoredFiles
	const partialToolTiming = analytics.activity.toolExecutionCount > 0 && (analytics.activity.toolTimeCoverage ?? 0) < 1
	const stats: Array<{ label: string; value: string; help?: string }> = [
		{ label: '总 Token', value: formatCompactNumber(analytics.total.total), help: '文件大小按整份会话筛选。指定日期、项目或模型时，只统计能归属到所选范围的步骤。' },
		{ label: 'Session', value: formatNumber(analytics.sessions.length) },
		{ label: '活跃天数', value: formatNumber(analytics.activeDays) },
		{ label: '项目', value: formatNumber(analytics.projects.length) },
		{ label: '模型步骤', value: formatNumber(analytics.requestCount), help: '两种日志格式去重后的用量样本数，近似 Codex 调用模型生成一次结果的次数；一个用户回合通常包含多个模型步骤。' },
		{ label: '缓存率', value: analytics.total.input ? `${((analytics.total.cachedInput / analytics.total.input) * 100).toFixed(1)}%` : '不可用', help: 'Cached Input Token 占全部 Input Token 的比例。' },
		{ label: '推理 Token / Output', value: formatPercent(analytics.activity.reasoningShareOfOutput), help: 'Reasoning Output Token 占全部 Output Token 的比例。工具调用参数属于非推理 Output，不计入推理 Token。' },
		{ label: '工具调用步骤率', value: formatPercent(analytics.activity.toolRequestRate), help: '产生至少一次逻辑工具调用的模型步骤，占全部有效模型步骤的比例；同一步骤调用多个工具仍只计一次。' },
		{ label: '工具耗时 / 步骤墙钟', value: formatPercent(analytics.activity.toolTimeShare), help: '当前筛选命中的模型步骤中，可确认工具执行区间的并集占步骤墙钟时间的比例；分子和分母使用相同的日期、项目及模型筛选。' },
		{ label: '累计工具墙钟', value: formatDurationMs(analytics.activity.toolDurationMs || undefined), help: '当前筛选范围内累计确认的工具执行墙钟时间，不是 CPU 时间、Token 成本或日历跨度。' }
	]

	const updateFilter = <K extends keyof SessionCollectionFilters,>(key: K, value: SessionCollectionFilters[K]) => onFiltersChange({ ...filters, [key]: value })

	return (
		<div className='max-sm:px-4'>
			<header className='border-b border-border pb-6'>
				<div className='flex flex-wrap items-start justify-between gap-5'>
					<div>
						<p className='text-brand text-xs tracking-[0.2em] uppercase'>Codex Session Timeline</p>
						<h1 className='mt-2 text-2xl font-semibold'>多 Session 时间线</h1>
						<p className='text-secondary mt-2 text-sm'>按模型步骤增量汇总 Token，并保留每次 Session 的完整审计下钻。</p>
					</div>
					{fileActions}
				</div>

				<div className='mt-5 grid grid-cols-2 border-y border-border sm:grid-cols-5 xl:grid-cols-10'>
					{stats.map((item, index) => <div key={item.label} className={`min-w-0 px-3 py-3 ${index > 0 ? 'lg:border-l lg:border-border' : ''}`}>
						<p className='text-secondary text-[10px]'><MetricLabel label={item.label} help={item.help} /></p>
						<p className='mt-1 truncate text-base font-semibold' title={item.label === '总 Token' ? formatNumber(analytics.total.total) : undefined}>{item.value}</p>
					</div>)}
				</div>
				<PerformanceStats metrics={analytics.performance} />
				<StorageStats storage={analytics.storage} onSelect={onSelect} />
			</header>

			{(issueCount > 0 || analytics.unallocatedTokens > 0 || partialToolTiming) && <div className='mt-4 border-l-2 border-amber-400 bg-amber-400/5 px-4 py-3 text-xs leading-5 text-amber-700'>
				<div className='flex items-start gap-2'><AlertTriangle size={15} className='mt-0.5 shrink-0' /><div>
					{analytics.unallocatedTokens > 0 && <p>其中 {formatNumber(analytics.unallocatedTokens)} Token 缺少模型步骤级细分，已按 Session 的结束时间和最终项目计入分布。</p>}
					{partialToolTiming && <p>工具耗时覆盖率为 {formatPercent(analytics.activity.toolTimeCoverage)}；工具耗时 / 步骤墙钟只统计能够确认时间区间的执行批次。</p>}
					{issueCount > 0 && <p>{failures.length} 个文件失败、{ignoredFiles} 个非 JSONL 文件被忽略。</p>}
				</div></div>
				{failures.length > 0 && <details className='mt-2 pl-6'><summary className='cursor-pointer'>查看失败文件</summary><ul className='mt-2 space-y-1 font-mono text-[11px]'>{failures.map(file => <li key={file.key}>{file.relativePath ?? file.name}：{file.message}</li>)}</ul></details>}
			</div>}

			<section className='mt-6 grid items-start gap-3 border-y border-border py-4 md:grid-cols-3'>
				<SelectMenu value={projectKey ?? ''} options={projectOptions} onChange={value => updateFilter('projectKey', value || undefined)} ariaLabel='筛选项目' label='项目' className={filterClass} />
				<SelectMenu value={model ?? ''} options={modelOptions} onChange={value => updateFilter('model', value || undefined)} ariaLabel='筛选模型' label='模型' className={filterClass} />
				<SelectMenu value={String(fileSize ?? '')} options={sizeOptions} onChange={value => updateFilter('fileSize', !value ? undefined : value === 'underMiB' ? value : Number(value))} ariaLabel='筛选文件大小' label='文件大小' className={filterClass} />
				{(projectKey || model || fileSize !== undefined || dateFrom || dateTo) && <button type='button' className='justify-self-start text-xs text-brand hover:underline md:col-span-3' onClick={() => onFiltersChange({order: filters.order})}>清除筛选</button>}
			</section>

			<div className='mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.45fr)_minmax(360px,0.8fr)]'>
				<section className='min-w-0 border-y border-border py-3'>
					<div className='mb-2 flex items-center justify-between gap-3 px-1'><h2 className='font-semibold'>Token 时间分布</h2><span className='text-secondary text-xs'>{analytics.daily.length} / {chartAnalytics.daily.length} 个活动日期</span></div>
					{chartAnalytics.daily.length ? <CollectionTokenChart data={chartAnalytics.daily} dateFrom={dateFrom} dateTo={dateTo} onRangeChange={(dateFrom, dateTo) => onFiltersChange({ ...filters, dateFrom, dateTo })} /> : <div className='text-secondary flex h-72 items-center justify-center text-xs'>没有可按日期归属的 Token 样本</div>}
				</section>
				<ProjectChart analytics={analytics} selected={projectKey} onSelect={key => updateFilter('projectKey', key)} />
			</div>

			<CollectionTimeline storage={analytics.storage} order={filters.order ?? 'newest'} onOrder={value => updateFilter('order', value)} onSelect={onSelect} />
		</div>
	)
}
