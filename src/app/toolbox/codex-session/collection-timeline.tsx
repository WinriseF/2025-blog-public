import { CalendarDays, FolderKanban, BookOpen } from 'lucide-react'
import { SelectMenu } from '@/components/ui/select-menu'
import { localDateKey, projectLabel } from '@/lib/codex-session/collection'
import { isLargeSession, largeFileBytes, MiB, type SessionOrder, type StorageMetrics } from '@/lib/codex-session/storage'
import type { SessionSummary } from '@/lib/codex-session/types'
import { formatBytes, formatCompactNumber, formatDate, formatNumber, formatPercent, formatShare } from './format'
import { hasCoverageGaps } from '@winrisef/codex-session/analytics'
import { VirtualList } from './virtual-list'

const orderOptions = [
	{ value: 'newest', label: '最新优先' },
	{ value: 'oldest', label: '最早优先' },
	{ value: 'largest', label: '文件从大到小' },
	{ value: 'smallest', label: '文件从小到大' },
	{ value: 'tokens', label: 'Token 从高到低' },
	{ value: 'steps', label: '模型步骤从多到少' },
	{ value: 'duration', label: '时间跨度从长到短' }
] as const

function formatDuration(start?: string, end?: string) {
	if (!start || !end) return '时长未知'
	const duration = new Date(end).getTime() - new Date(start).getTime()
	if (!Number.isFinite(duration) || duration < 0) return '时长未知'
	const minutes = Math.round(duration / 60_000)
	if (minutes < 60) return `${minutes} 分钟跨度`
	const hours = Math.floor(minutes / 60)
	return `${hours} 小时 ${minutes % 60} 分钟跨度`
}

function FileSize({ session, storage }: { session: SessionSummary; storage: StorageMetrics }) {
	const { size, name, lineCount } = session.source
	const title = [
		formatNumber(size) + ' B · ' + (/\.zst$/i.test(name) ? 'JSONL.ZST' : /\.gz$/i.test(name) ? 'JSONL.GZ' : 'JSONL'),
		'占当前集合 ' + formatShare(size, storage.totalBytes),
		'大小排名 ' + storage.ranks.get(session.key) + ' / ' + storage.ranked.length,
		formatNumber(lineCount) + ' 行'
	].join('\n')
	return (
		<span title={title} className={sizeTone(size)}>
			{formatBytes(size)}
		</span>
	)
}

function sizeTone(bytes: number) {
	if (bytes >= 1024 * MiB) return 'font-bold text-amber-600'
	if (bytes >= 500 * MiB) return 'text-amber-600'
	if (bytes >= largeFileBytes) return 'font-semibold'
	if (bytes < 10 * MiB) return 'text-secondary'
}

type TimelineProps = {
	selectedKey?: string
	scoped?: boolean
	storage: StorageMetrics
	order: SessionOrder
	onOrder: (value: SessionOrder) => void
	onSelect: (session: SessionSummary, line?: number, quick?: boolean) => void
}

export function CollectionTimeline({ selectedKey, scoped, storage, order, onOrder, onSelect }: TimelineProps) {
	const chronological = order === 'newest' || order === 'oldest'
	const timeline = storage.ordered
	return (
		<section className='mt-8'>
			<div className='mb-3 flex flex-wrap items-center justify-between gap-3'>
				<div className='flex flex-wrap items-center gap-2'>
					<CalendarDays size={17} className='text-brand' />
					<h2 className='font-semibold'>{chronological ? 'Session 时间轴' : 'Session 列表'}</h2>
					<span className='text-secondary text-xs'>
						{formatNumber(timeline.length)} 个 Session · {formatBytes(storage.totalBytes)}
					</span>
				</div>
				<SelectMenu<SessionOrder> compact ariaLabel='Session 排序' value={order} options={orderOptions} onChange={onOrder} className='w-44' />
			</div>
			<VirtualList
				key={order}
				scrollToKey={selectedKey}
				items={timeline}
				estimateSize={118}
				getKey={session => session.key}
				empty='当前筛选范围内没有 Session'
				renderItem={(session, index) => {
					const { meta, activity, key: path } = session
					const day = localDateKey(meta.startedAt)
					const showDay = !chronological || !index || day !== localDateKey(timeline[index - 1].meta.startedAt)
					const tokens = session.tokens
					return (
						<div className='border-border grid grid-cols-[108px_minmax(0,1fr)] border-b max-sm:grid-cols-1'>
							<div className='text-secondary flex flex-col gap-1 px-3 py-4 text-xs whitespace-nowrap'>
								{!chronological && <span className='text-brand mr-1 font-mono'>#{index + 1}</span>}
								{showDay && (day ?? '日期未知')}
								{isLargeSession(session.source.size, session.decodedBytes) && (
									<button
										type='button'
										className='text-brand hover:bg-brand/10 inline-flex w-fit items-center gap-1 rounded-md py-1 pr-1.5'
										title='按页查看消息，暂不解析完整审计'
										onClick={() => onSelect(session, undefined, true)}>
										<BookOpen size={13} />
										对话速览
									</button>
								)}
							</div>
							<button
								type='button'
								onClick={() => onSelect(session)}
								className='hover:bg-background/25 border-border flex min-w-0 items-start gap-3 border-l px-4 py-4 text-left transition max-sm:border-l-0 max-sm:pt-0'>
								<FolderKanban size={16} className='text-brand mx-2 mt-2.5 shrink-0' />
								<div className='min-w-0 flex-1'>
									<div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
										<p className='truncate font-medium'>{session.projectKeys.map(projectLabel).join(' / ')}</p>
										<span className='ml-auto flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums'>
											<span className='text-brand' title={tokens === undefined ? '未记录 Token' : `${formatNumber(tokens)} Token`}>
												{tokens === undefined ? '未记录 Token' : (scoped ? '整份 ' : '') + formatCompactNumber(tokens) + ' Token'}
											</span>
											<FileSize session={session} storage={storage} />
										</span>
									</div>
									<p className='text-secondary mt-1 truncate font-mono text-[10px]' title={path}>
										{path}
									</p>
									<div className='text-secondary mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px]'>
										<span>{formatDate(meta.startedAt)}</span>
										<span>{formatDuration(meta.startedAt, meta.endedAt)}</span>
										<span>{meta.model ?? '未知模型'}</span>
										<span>{session.requestCount} 个模型步骤</span>
										<span>推理 {formatPercent(activity.reasoningShareOfOutput)}</span>
										<span>工具步骤 {formatPercent(activity.toolRequestRate)}</span>
										{session.recordedTokens !== tokens && <span className='text-amber-600'>累计与步骤冲突</span>}
										{session.scope === 'possibly-inherited' && <span className='text-amber-600'>fork / subagent</span>}
										{hasCoverageGaps(session.coverage) && <span className='text-amber-600'>解析受限</span>}
										{session.warningCount > 0 && <span className='text-rose-500'>{session.warningCount} 个警告</span>}
									</div>
								</div>
							</button>
						</div>
					)
				}}
			/>
		</section>
	)
}
