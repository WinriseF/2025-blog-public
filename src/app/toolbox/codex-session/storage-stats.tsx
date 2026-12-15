import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { MiB, type StorageMetrics } from '@/lib/codex-session/storage'
import type { SessionSummary } from '@/lib/codex-session/types'
import { projectLabel, primaryProject } from '@/lib/codex-session/collection'
import { formatBytes, formatNumber, formatShare } from './format'
import { MetricLabel, MetricSwitch } from './metric-help'

const modes = { count: '文件数量', bytes: '占用空间' }

function size(bytes?: number) {
	return bytes === undefined ? '—' : formatBytes(Math.round(bytes))
}

type Props = {
	storage: StorageMetrics
	onSelect: (session: SessionSummary) => void
}

export function StorageStats({ storage, onSelect }: Props) {
	const [expanded, setExpanded] = useState(false)
	const toggle = () => setExpanded(value => !value)
	const { totalBytes, averageBytes, medianBytes, p95Bytes, ranked, largeCount } = storage
	const stats = [
		{
			label: '文件总大小',
			value: size(totalBytes),
			help: '每个命中的文件按导入时的完整大小计一次，Gzip 文件按压缩后的大小计。排除失败和忽略的文件。'
		},
		{ label: '平均大小', value: size(averageBytes) },
		{ label: '中位数 P50', value: size(medianBytes) },
		{ label: '文件大小 P95', value: size(p95Bytes), help: '按文件大小从小到大排列，取覆盖至少 95% 文件的最小值。' },
		{ label: '最大文件', value: size(ranked[0]?.source.size) },
		{ label: '大文件 ≥ 100 MiB', value: formatNumber(largeCount) + ' 个' }
	]
	return (
		<section aria-label='文件存储' className='border-border mt-4 border-y'>
			<div className='border-border flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs'>
				<h2 className='font-medium'>文件存储</h2>
				<button type='button' className='text-brand flex items-center gap-1 hover:underline' aria-expanded={expanded} onClick={toggle}>
					{expanded ? '收起' : '展开'}存储分析 <ChevronDown size={14} className={expanded ? 'rotate-180' : ''} />
				</button>
			</div>
			<dl className='grid grid-cols-3 lg:grid-cols-6'>
				{stats.map(({ label, value, help }) => (
					<div key={label} className='border-border min-w-0 px-3 py-3 lg:border-l lg:first:border-l-0'>
						<dt className='text-secondary text-[10px]'>
							<MetricLabel label={label} help={help} wrap />
						</dt>
						<dd className='mt-1 text-sm font-semibold tabular-nums'>{value}</dd>
					</div>
				))}
			</dl>
			{expanded && <StorageDetails storage={storage} onSelect={onSelect} />}
		</section>
	)
}

function StorageDetails({ storage, onSelect }: Props) {
	const [mode, setMode] = useState<keyof typeof modes>('count')
	const [showTen, setShowTen] = useState(false)
	const { ranked, totalBytes, buckets, largeBytes, top5Bytes, top10Bytes } = storage
	const maximum = Math.max(1, ...buckets.map(bucket => bucket[mode]))
	const share = (bytes: number) => formatShare(bytes, totalBytes)
	if (!ranked.length) return <p className='text-secondary border-border border-t py-6 text-center text-xs'>当前范围没有文件</p>
	return (
		<div className='border-border grid gap-6 border-t p-3 text-xs md:grid-cols-2'>
			<div className='min-w-0'>
				<div className='mb-3 flex items-center justify-between gap-2'>
					<h3 className='font-medium'>文件大小分布</h3>
					<MetricSwitch options={modes} value={mode} onChange={setMode} />
				</div>
				{buckets.map(bucket => {
					const { lower, upper, count, bytes } = bucket
					const label = !lower ? '< 1 MiB' : upper === Infinity ? '≥ 1 GiB' : lower / MiB + '–' + upper / MiB + ' MiB'
					return (
						<div
							key={lower}
							className='grid grid-cols-[6.5rem_1fr_5rem] items-center gap-2 py-2 tabular-nums'
							title={formatNumber(count) + ' 个文件 · ' + size(bytes) + (upper !== Infinity ? '（不含区间上限）' : '')}>
							<span className='text-secondary text-[11px]'>{label}</span>
							<div className='bg-border/50 h-2 rounded-full'>
								<div className='bg-brand h-full rounded-full' style={{ width: (bucket[mode] / maximum) * 100 + '%' }} />
							</div>
							<span className='text-right'>{mode === 'bytes' ? size(bytes) : formatNumber(count) + ' 个'}</span>
						</div>
					)
				})}
				<p className='text-secondary mt-2'>
					≥ 100 MiB 的文件共 {size(largeBytes)}，占 {share(largeBytes)}
				</p>
			</div>
			<div className='min-w-0'>
				<div className='mb-3 flex min-h-6 items-center justify-between gap-2'>
					<h3 className='font-medium'>存储占用排行</h3>
					{ranked.length > 5 && (
						<button type='button' className='text-brand hover:underline' aria-expanded={showTen} onClick={() => setShowTen(v => !v)}>
							{showTen ? '只看前 5' : '查看前 ' + Math.min(10, ranked.length)}
						</button>
					)}
				</div>
				{ranked.slice(0, showTen ? 10 : 5).map((session, i) => (
					<button
						key={session.key}
						type='button'
						onClick={() => onSelect(session)}
						className='hover:text-brand flex w-full items-center gap-2 py-1 text-left tabular-nums'
						title={'打开 ' + (session.relativePath ?? session.source.name)}>
						<span className='text-secondary w-5 shrink-0'>{i + 1}</span>
						<span className='min-w-0 flex-1'>
							<span className='block truncate'>{projectLabel(primaryProject(session))}</span>
							<span className='text-secondary block truncate text-[10px]'>{session.source.name}</span>
						</span>
						<span>{size(session.source.size)}</span>
						<span className='text-secondary w-12 text-right'>{share(session.source.size)}</span>
					</button>
				))}
				<p className='text-secondary mt-2'>
					最大文件占 {share(ranked[0].source.size)}
					{ranked.length >= 5 && ' · 前 5 占 ' + share(top5Bytes)}
					{ranked.length >= 10 && ' · 前 10 占 ' + share(top10Bytes)}
				</p>
			</div>
		</div>
	)
}
