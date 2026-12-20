'use client'

import { useEffect, useEffectEvent, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Clock3, HardDrive, Maximize, Minimize, RotateCcw, Search, SquareMinus, SquarePlus, ZoomIn } from 'lucide-react'
import type { DetailResult, SessionParseResult, TraceEvent } from '@/lib/codex-session/types'
import { ActivityStats } from '../activity-stats'
import { formatDurationMs, formatNumber } from '../format'
import { hasTiming, intersect, project, projectSize, zoomTo, type Range, type RowMetric } from './timeline-layout'
import { TraceList, useTraceList } from './trace-list'
import { Timeline } from './timeline'
import { Inspector } from './inspector'
import { useSearch } from './use-trace-reader'
import css from './trajectory.module.css'

type ExplorerProps = {
	result: SessionParseResult
	file: File
	metrics?: Map<string, RowMetric>
	filter?: Set<string>
	onMatches?: (matches: Set<string> | null) => void
	target?: { id: string }
	active?: boolean
	tools?: ReactNode
	footer?: ReactNode
	inspector: (event: TraceEvent, close: () => void) => ReactNode
}

export function TraceExplorer({ result, file, metrics, filter, onMatches, target, active = true, tools, footer, inspector }: ExplorerProps) {
	const { trajectory: events, activity } = result
	const [full, setFull] = useState(false)
	const [weighted, setWeighted] = useState(!!metrics)
	const [zoom, setZoom] = useState<Range>()
	const [range, setRange] = useState<Range | null>(null)
	const [selected, setSelected] = useState<TraceEvent>()
	const [query, setQuery] = useState('')
	const search = query.trim().toLowerCase()
	const found = useSearch(file, search)
	const list = useTraceList(result, search, found?.lines, filter)
	const { matches } = list
	useEffect(() => {
		onMatches?.(matches)
	}, [matches, onMatches])
	const canWeight = useMemo(() => !!metrics || hasTiming(events), [events, metrics])
	const model = useMemo(() => (weighted && metrics ? projectSize(events, metrics) : project(events, weighted)), [events, weighted, metrics])
	const focus = useMemo(() => (range ? new Set(model.spans.filter(s => intersect(s.start, s.end, range)).map(s => s.event.id)) : null), [range, model])
	useEffect(() => {
		if (!full) return
		const value = document.body.style.overflow
		document.body.style.overflow = 'hidden'
		return () => {
			document.body.style.overflow = value
		}
	}, [full])
	useEffect(() => {
		function escape(e: KeyboardEvent) {
			if (!active || e.defaultPrevented || e.key !== 'Escape') return
			if (selected) setSelected(undefined)
			else if (range) setRange(null)
			else if (query) setQuery('')
			else if (full) setFull(false)
		}
		window.addEventListener('keydown', escape)
		return () => window.removeEventListener('keydown', escape)
	}, [selected, range, query, full, active])
	function reveal(event: TraceEvent) {
		if (matches && !matches.has(event.id)) setQuery('')
		list.reveal(event)
	}
	function selectRow(event: TraceEvent) {
		setSelected(selected?.id === event.id ? undefined : event)
		if (!zoom || selected?.id === event.id) return
		const span = model.spans.find(item => item.event === event)
		if (span && !intersect(span.start, span.end, zoom)) setZoom(zoomTo(model, span.start, zoom[1] - zoom[0]))
	}
	function reset() {
		setRange(null)
		setZoom(undefined)
	}
	function toggleFull() {
		list.rememberPosition()
		setFull(!full)
	}
	const locate = useEffectEvent((id: string) => {
		const event = events.find(e => e.id === id)
		if (event) {
			reset()
			setQuery('')
			list.reveal(event)
			setSelected(event)
		}
	})
	useEffect(() => {
		if (target) locate(target.id)
	}, [target])
	const current = selected && (!matches || matches.has(selected.id)) ? events.find(event => event.id === selected.id) : undefined
	const elapsed = Date.parse(result.meta.endedAt ?? '') - Date.parse(result.meta.startedAt ?? '')
	const pane = (
		<section className={css.root} aria-label={metrics ? '归档记录' : 'Session 执行轨迹'} data-full={full || undefined}>
			<div className={css.toolbar}>
				<button
					aria-pressed={weighted}
					disabled={!canWeight}
					title={weighted ? '切换到事件顺序' : metrics ? '按原始字节大小排列' : '按耗时排列，压缩空闲间隔'}
					onClick={() => {
						setWeighted(!weighted)
						reset()
					}}>
					{metrics ? (
						<>
							<HardDrive />
							体积
						</>
					) : (
						<>
							<Clock3 />
							耗时
						</>
					)}
				</button>
				{list.controls
					.filter(c => !metrics || !c.disabled)
					.map(({ label, active, disabled, toggle }) => (
						<button
							key={label}
							disabled={!!matches || disabled}
							aria-pressed={active}
							title={search ? '搜索时自动展开' : (active ? '展开' : '折叠') + label}
							onClick={toggle}>
							{active ? <SquarePlus /> : <SquareMinus />}
							{label}
						</button>
					))}
				{range && (
					<button
						aria-label='放大选区'
						title='放大选区'
						onClick={() => {
							setZoom(zoomTo(model, (range[0] + range[1]) / 2, range[1] - range[0]))
							setRange(null)
						}}>
						<ZoomIn />
					</button>
				)}
				{(range || zoom) && (
					<button aria-label='恢复全览' title='恢复全览' onClick={reset}>
						<RotateCcw />
					</button>
				)}
				{tools}
				<label className={css.search}>
					<Search />
					<input
						type='search'
						placeholder='搜索执行记录'
						aria-label='搜索执行记录'
						value={query}
						onChange={e => {
							setQuery(e.target.value)
							setSelected(undefined)
							list.scroller.current?.scrollTo(0, 0)
						}}
					/>
					{search && (
						<span>
							{matches?.size}
							{!found ? '…' : ''}
						</span>
					)}
				</label>
				<button aria-label={full ? '退出全屏' : '全屏查看'} title={full ? '退出全屏' : '全屏查看'} onClick={toggleFull}>
					{full ? <Minimize /> : <Maximize />}
				</button>
			</div>
			<Timeline
				metrics={metrics}
				model={model}
				matches={matches}
				selected={current}
				range={range}
				zoom={zoom}
				onZoom={setZoom}
				onRange={next => {
					setRange(next)
					if (!next) return
					setSelected(undefined)
					const first = model.spans.find(s => intersect(s.start, s.end, next) && (!matches || matches.has(s.event.id)))
					if (first) reveal(first.event)
				}}
				onSelect={event => {
					reveal(event)
					setSelected(event)
				}}
			/>
			<div className={css.split}>
				<TraceList metrics={metrics} list={list} focus={focus} selected={current} onSelect={selectRow} loading={!!search && !found} />
				{current && inspector(current, () => setSelected(undefined))}
			</div>
			<footer title='单击色块查看详情，拖选聚焦，滚轮缩放，右键拖动平移，双击恢复全览'>
				{focus ? '选中 ' + focus.size + ' 条记录' : weighted ? (metrics ? '体积分布' : '耗时 · 已压缩空档') : '事件顺序'}
				{footer ?? (
					<>
						<span>
							{formatNumber(activity.requests.length)} 个模型步骤 · {formatNumber(activity.metrics.logicalToolCallCount)} 次工具调用
						</span>
						{elapsed >= 0 && <time>{formatDurationMs(elapsed)}</time>}
					</>
				)}
			</footer>
		</section>
	)
	return full ? createPortal(pane, document.body) : pane
}
export function TrajectoryView({ result, file, targetLine }: { result: DetailResult; file: File; targetLine?: number }) {
	const target = useMemo(
		() => (targetLine ? result.trajectory.find(event => event.refs.some(ref => ref.line === targetLine)) : undefined),
		[result, targetLine]
	)
	const { activity } = result
	if (!result.trajectory.length) return <ActivityStats activity={activity} />
	return (
		<>
			{targetLine && !target && <p className='text-secondary text-xs'>匹配行 L{targetLine} 未关联到轨迹事件。</p>}
			<TraceExplorer
				target={target}
				result={result}
				file={file}
				inspector={(event, close) => <Inspector key={event.id} file={file} event={event} audit={result.fileAudit} inferredModel={event.step && result.inferredModels.get(event.step.sequence)} close={close} />}
			/>
			<details className='border-border mt-4 border-y'>
				<summary className='cursor-pointer py-3 text-xs font-medium'>活动统计与耗时分析</summary>
				<ActivityStats activity={activity} />
			</details>
		</>
	)
}
