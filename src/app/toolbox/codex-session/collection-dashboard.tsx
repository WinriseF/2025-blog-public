'use client'

import { useMemo, type ReactNode } from 'react'
import { FolderOpen } from 'lucide-react'
import { SelectMenu } from '@/components/ui/select-menu'
import { projectLabel } from '@/lib/codex-session/collection'
import { MiB, storageView } from '@/lib/codex-session/storage'
import type { SessionBatchResult, SessionCollectionFilters, SessionSummary } from '@/lib/codex-session/types'
import type { SearchClient } from './search-client'
import { CollectionSearch } from './collection-search'
import { UsageDetails } from './usage-details'
import CollectionTokenChart from './collection-token-chart'
import { formatCompactNumber, formatDurationMs, formatNumber, formatPercent } from './format'
import { MetricLabel } from './metric-help'
import { ParseDiagnostics } from './parse-diagnostics'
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

type CollectionDashboardProps = SessionBatchResult & {
	sourceName?: string
	importing?: number
	ignoredFiles: number
	onSelect: (session: SessionSummary, line?: number, quick?: boolean) => void
	searchClient: SearchClient
	selectedKey?: string
	fileActions: ReactNode
	filters: SessionCollectionFilters
	onFiltersChange: (filters: SessionCollectionFilters) => void
}

export function CollectionDashboard(props: CollectionDashboardProps) {
	const { searchClient, importing, selectedKey, view, sessions, failures, ignoredFiles, onSelect, fileActions, filters, onFiltersChange } = props
	const { projectOptions, modelOptions } = useMemo(() => {
		const projects = new Set<string>()
		const models = new Set<string>()
		for (const session of sessions) {
			for (const key of session.projectKeys) projects.add(key)
			for (const model of session.meta.models) models.add(model)
		}
		return {
			projectOptions: [{ value: '', label: '全部项目' }, ...[...projects].sort().map(value => ({ value, label: projectLabel(value) }))],
			modelOptions: [{ value: '', label: '全部模型' }, ...[...models].sort().map(value => ({ value, label: value }))]
		}
	}, [sessions])
	const { projectKey, model, fileSize, dateFrom, dateTo } = filters
	const cards = useMemo(() => new Map(sessions.map(s => [s.key, s])), [sessions])
	const storage = useMemo(() => storageView(cards, view), [cards, view])
	const analytics = view.metrics
	const chartPending = projectKey !== view.projectKey || model !== view.model || fileSize !== view.fileSize
	const issueCount = failures.length + ignoredFiles
	const partialToolTiming = analytics.activity.toolExecutionCount > 0 && (analytics.activity.toolTimeCoverage ?? 0) < 1
	const stats: Array<{ label: string; value: string; help?: string }> = [
		{ label: '总 Token', value: formatCompactNumber(analytics.total.total), help: '文件大小按整份会话筛选。指定日期、项目或模型时，只统计能归属到所选范围的步骤。' },
		{ label: 'Session', value: formatNumber(analytics.sourceIds.length) },
		{ label: '活跃天数', value: formatNumber(analytics.activeDays) },
		{ label: '项目', value: formatNumber(analytics.projects.length) },
		{ label: '模型步骤', value: formatNumber(analytics.activity.requestCount), help: '去重后的用量样本数，一个回合可包含多个模型步骤。' },
		{ label: '缓存率', value: formatPercent(analytics.cacheRate), help: 'Cached Input Token 占全部 Input Token 的比例。' },
		{ label: '推理占比', value: formatPercent(analytics.activity.reasoningShareOfOutput), help: '推理 Token 占全部输出 Token 的比例。' },
		{ label: '工具调用步骤率', value: formatPercent(analytics.activity.toolRequestRate), help: '调用过工具的模型步骤占比，每步只计一次。' },
		{ label: '工具耗时占比', value: formatPercent(analytics.activity.toolTimeShare), help: '工具执行时间占模型步骤总耗时的比例。并行重叠的时段只计一次。' },
		{ label: '工具总耗时', value: formatDurationMs(analytics.activity.toolDurationMs || undefined), help: '当前筛选范围内的工具执行时间，重叠时段只计一次。' }
	]

	const updateFilter = <K extends keyof SessionCollectionFilters,>(key: K, value: SessionCollectionFilters[K]) => onFiltersChange({ ...filters, [key]: value })

	return (
		<div className='max-sm:px-4'>
			<header className='@container'>
				<div className='grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_auto]'>
					<div className='flex min-w-0 items-center gap-3 lg:flex-col lg:items-start lg:gap-2'>
						<h1 className='shrink-0 text-2xl font-semibold'>多 Session 时间线</h1>
						{importing ? (
							<p role='status' className='text-brand text-xs'>正在导入 · 已就绪 {sessions.length} / {importing} 份</p>
						) : props.sourceName && (
							<p className='text-secondary flex min-w-0 max-w-full items-center gap-1.5 text-xs' title={props.sourceName}>
								<FolderOpen size={14} className='shrink-0' /><span className='truncate'>{props.sourceName}</span>
							</p>
						)}
					</div>
					{fileActions}
				</div>

				<div className='mt-4 grid grid-cols-2 border-y border-border @xl:grid-cols-5 @6xl:grid-cols-10'>
					{stats.map(item => <div key={item.label} className='border-border min-w-0 p-3 @6xl:border-l @6xl:first:border-l-0'>
						<p className='text-secondary text-[10px]'><MetricLabel label={item.label} help={item.help} /></p>
						<p className='mt-1 truncate text-base font-semibold' title={item.label === '总 Token' ? formatNumber(analytics.total.total) : undefined}>{item.value}</p>
					</div>)}
				</div>
				<PerformanceStats metrics={analytics.performance} />
				<StorageStats storage={storage} onSelect={onSelect} />
			</header>

			<ParseDiagnostics sessions={storage.ordered} />
			{issueCount > 0 && (
				<details className='text-secondary mt-3 text-xs leading-5'>
					<summary className='cursor-pointer'>导入明细 · 成功 {sessions.length} · 失败 {failures.length} · 忽略 {ignoredFiles}</summary>
					{ignoredFiles > 0 && <p>已忽略 {ignoredFiles} 个非日志文件。</p>}
					<ul className='mt-1 space-y-1 break-all font-mono'>
						{failures.map(file => <li key={file.key}>{file.key}：{file.message}</li>)}
					</ul>
				</details>
			)}
			{analytics.unallocatedTokens > 0 && <p className='text-secondary mt-3 text-xs'>{formatNumber(analytics.unallocatedTokens)} Token 无步骤明细，按会话结束时间和最终项目统计。</p>}
			{partialToolTiming && <p className='text-secondary mt-3 text-xs'>工具耗时覆盖率 {formatPercent(analytics.activity.toolTimeCoverage)}</p>}

			<section className='mt-6 grid items-start gap-3 border-y border-border py-4 md:grid-cols-3'>
				<SelectMenu value={projectKey ?? ''} options={projectOptions} onChange={value => updateFilter('projectKey', value || undefined)} ariaLabel='筛选项目' label='项目' className={filterClass} />
				<SelectMenu value={model ?? ''} options={modelOptions} onChange={value => updateFilter('model', value || undefined)} ariaLabel='筛选模型' label='模型' className={filterClass} />
				<SelectMenu value={String(fileSize ?? '')} options={sizeOptions} onChange={value => updateFilter('fileSize', !value ? undefined : value === 'underMiB' ? value : Number(value))} ariaLabel='筛选文件大小' label='文件大小' className={filterClass} />
				{(projectKey || model || fileSize !== undefined) && <button type='button' className='justify-self-start text-xs text-brand hover:underline md:col-span-3' onClick={() => onFiltersChange({ order: filters.order })}>清除筛选</button>}
			</section>

			{!importing && <CollectionSearch client={searchClient} sessions={storage.ordered} onSelect={onSelect} />}
			{!importing && view.usage && <UsageDetails usage={view.usage} sessions={storage.ordered} onSelect={onSelect} />}
			<div className='mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.45fr)_minmax(360px,0.8fr)]'>
				<section className='min-w-0 border-y border-border py-3'>
					<div className='mb-2 flex items-center justify-between gap-3 px-1'><h2 className='font-semibold'>Token 时间分布</h2><span className='text-secondary text-xs'>{analytics.daily.length} / {view.chart.length} 个活跃日</span></div>
					{chartPending ? <div className='h-72' aria-busy /> : view.chart.length ? <CollectionTokenChart data={view.chart} selected={analytics.daily} dateFrom={dateFrom} dateTo={dateTo} onRangeChange={(dateFrom, dateTo) => onFiltersChange({ ...filters, dateFrom, dateTo })} /> : <div className='text-secondary flex h-72 items-center justify-center text-xs'>没有可按日期归属的 Token 样本</div>}
				</section>
				<ProjectChart analytics={analytics} selected={projectKey} onSelect={key => updateFilter('projectKey', key)} />
			</div>

			<CollectionTimeline selectedKey={selectedKey} scoped={!!(projectKey || model || dateFrom || dateTo)} storage={storage} order={view.order} onOrder={value => updateFilter('order', value)} onSelect={onSelect} />
		</div>
	)
}
