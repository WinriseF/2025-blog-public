import { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { SessionParseResult, TraceEvent } from '@/lib/codex-session/types'
import { formatBytes, formatCompactNumber, formatDurationMs, statusLabels } from '../format'
import { duration, type RowMetric } from './timeline-layout'
import { indexTrace, matchEvents, visibleRows } from './trace-rows'
import css from './trajectory.module.css'

function toggled<T>(set: Set<T>, key: T) {
	const next = new Set(set)
	if (!next.delete(key)) next.add(key)
	return next
}

export function useTraceList(result: SessionParseResult, search: string, lines?: Set<number>, filter?: Set<string>) {
	const { trajectory: events, performance } = result
	const scroller = useRef<HTMLDivElement>(null)
	const [folded, setFolded] = useState(new Set<number>())
	const [hidden, setHidden] = useState(new Set<string>())
	const [hideTools, setHideTools] = useState(false)
	const index = useMemo(() => indexTrace(events, performance.turns), [events, performance.turns])
	const { children, parents, turns } = index
	const matches = useMemo(() => {
		const found = matchEvents(events, search, lines)
		if (!filter) return found
		return found ? new Set([...found].filter(id => filter.has(id))) : filter
	}, [events, search, lines, filter])
	const rows = useMemo(() => visibleRows(index, matches, folded, hidden, hideTools), [index, matches, folded, hidden, hideTools])
	const virtual = useVirtualizer({
		count: rows.length,
		getScrollElement: () => scroller.current,
		getItemKey: i => rows[i].key,
		estimateSize: () => 34,
		overscan: 10,
		useFlushSync: false
	})
	const [jump, setJump] = useState<{ key: string; align?: 'start' | 'center' }>()
	useEffect(() => {
		if (!jump) return
		const index = rows.findIndex(row => row.key === jump.key)
		if (index >= 0) {
			virtual.scrollToIndex(index, { align: jump.align ?? 'center' })
			setJump(undefined)
		}
	}, [jump, rows, virtual])
	function reveal(event: TraceEvent) {
		if (folded.has(event.turn)) setFolded(toggled(folded, event.turn))
		if (event.tool) setHideTools(false)
		if (event.parentId) {
			const next = new Set(hidden)
			let id: string | undefined = event.parentId
			while (id && next.size) {
				next.delete(id)
				id = parents.get(id)
			}
			setHidden(next)
		}
		setJump({ key: event.id })
	}
	function rememberPosition() {
		const top = scroller.current?.scrollTop ?? 0
		const first = virtual.getVirtualItems().find(item => item.start >= top)
		if (first) setJump({ key: rows[first.index].key, align: 'start' })
	}
	const allFolded = turns.length > 0 && folded.size === turns.length
	const allHidden = children.size > 0 && children.size === hidden.size
	const controls = [
		{ label: '回合', active: allFolded, disabled: !turns.length, toggle: () => setFolded(new Set(allFolded ? [] : turns)) },
		{ label: '调用', active: hideTools, disabled: !result.activity.tools.length, toggle: () => setHideTools(!hideTools) },
		{ label: '子调用', active: allHidden, disabled: !children.size || hideTools, toggle: () => setHidden(new Set(allHidden ? [] : children.keys())) }
	]
	return {
		scroller,
		virtual,
		rows,
		children,
		matches,
		controls,
		folded,
		hidden,
		reveal,
		rememberPosition,
		toggleTurn: (turn: number) => setFolded(toggled(folded, turn)),
		toggleChildren: (id: string) => setHidden(toggled(hidden, id))
	}
}

type ListProps = {
	metrics?: Map<string, RowMetric>
	list: ReturnType<typeof useTraceList>
	focus: Set<string> | null
	selected?: TraceEvent
	onSelect: (event: TraceEvent) => void
	loading: boolean
}

export function TraceList({ metrics, list, focus, selected, onSelect, loading }: ListProps) {
	const { scroller, virtual, rows, children, matches, folded, hidden } = list
	return (
		<div ref={scroller} className={css.scroller}>
			{!rows.length && <div className='text-secondary p-8 text-center'>{loading ? '正在搜索完整记录…' : '没有匹配的记录'}</div>}
			<div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
				{virtual.getVirtualItems().map(item => {
					const row = rows[item.index]
					const pos = { transform: 'translateY(' + item.start + 'px)' }
					if ('turn' in row) {
						const closed = folded.has(row.turn) && !matches
						return (
							<button key={row.key} style={pos} className={css.turn} disabled={!!matches} aria-expanded={!closed} onClick={() => list.toggleTurn(row.turn)}>
								{closed ? <ChevronRight /> : <ChevronDown />}
								<strong>Turn {row.turn}</strong>
								<span className='truncate'>{closed && row.label}</span>
								<small>
									{row.count} 条{row.time !== undefined ? ' · ' + formatDurationMs(row.time) : ''}
								</small>
							</button>
						)
					}
					const e = row.event
					return (
						<RecordRow
							key={row.key}
							event={e}
							metric={metrics?.get(e.id)}
							top={item.start}
							selected={selected === e}
							dim={!!focus && !focus.has(e.id)}
							count={children.get(e.id)}
							closed={hidden.has(e.id) && !matches}
							toggle={matches ? undefined : () => list.toggleChildren(e.id)}
							select={() => onSelect(e)}
						/>
					)
				})}
			</div>
		</div>
	)
}

type RecordProps = {
	metric?: RowMetric
	event: TraceEvent
	top: number
	count?: number
	selected: boolean
	closed: boolean
	dim: boolean
	toggle?: () => void
	select: () => void
}
function RecordRow({ metric, event: e, top, count, selected, closed, dim, toggle, select }: RecordProps) {
	const status = e.tool?.status
	const elapsed = duration(e)
	const preview = e.kind === 'assistant' ? e.preview.replace(/(\*\*|`)(.+?)\1/g, '$2') : e.preview

	return (
		<div
			style={{ transform: 'translateY(' + top + 'px)' }}
			className={css.row}
			data-kind={e.kind}
			data-child={!!e.parentId || undefined}
			data-edited={metric?.after !== undefined || undefined}
			data-current={selected || undefined}
			data-dim={dim || undefined}
			data-failed={status === 'failed' || status === 'interrupted' || undefined}>
			{count && toggle ? (
				<button
					className={css.fold}
					aria-label={(closed ? '展开' : '折叠') + ' ' + (e.tool?.name ?? e.kind) + ' 子调用'}
					aria-expanded={!closed}
					onClick={toggle}>
					{closed ? <ChevronRight /> : <ChevronDown />}
				</button>
			) : null}
			<button className={css.record} onClick={select} aria-pressed={selected}>
				<span className={css.kind}>
					<b>{e.kind}</b>
				</span>
				<span className={css.text}>
					{metric && <small className='text-secondary mr-2 font-mono'>L{e.refs[0].line}</small>}
					{e.tool && <strong>{e.tool.name}</strong>}
					{closed && count ? count + ' 个子调用' : preview}
				</span>
				{(status === 'failed' || status === 'interrupted') && <span className={css.failure}>{statusLabels[status]}</span>}
				{!metric && e.step && (
					<span className={css.tokens} title='该步骤的 Output Token'>
						{formatCompactNumber(e.step.outputTokens)} out
					</span>
				)}
				{metric ? (
					<time>
						{formatBytes(metric.bytes)}
						{metric.after !== undefined && <b className={css.delta}> → {metric.after === 0 ? '删除' : formatBytes(metric.after)}</b>}
					</time>
				) : (
					<time title={e.step ? '模型步骤跨度，可能包含工具和等待时间' : undefined}>{elapsed !== undefined ? formatDurationMs(elapsed) : ''}</time>
				)}
			</button>
		</div>
	)
}
