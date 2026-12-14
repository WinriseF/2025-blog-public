'use client'

import { useMemo, useRef, useState } from 'react'
import { ArrowRight, ChevronDown, FileText, HardDrive, ImageIcon, LoaderCircle, Settings2, ShieldCheck, Zap } from 'lucide-react'
import { SelectMenu } from '@/components/ui/select-menu'
import type { SessionParseResult, SessionCompressionRecord as Entry } from '@/lib/codex-session/types'
import { mediaRemoved, type Preset } from '@/lib/codex-session/archive/rules'
import { formatBytes, formatNumber } from '../format'
import { TraceExplorer } from '../trajectory/trajectory-view'
import { ArchiveInspector } from './archive-inspector'
import { Review, RulePanel } from './archive-controls'
import { useArchive } from './use-archive'
import { archiveEvents, breakdown, categories, category } from './records'
import css from './archive.module.css'

const sizeOptions = [{ value: '0', label: '全部大小' }, ...[8192, 65536, 1048576].map(n => ({ value: String(n), label: '≥ ' + formatBytes(n) }))]

const presets = [
	{ key: 'audit', name: '审计归档', icon: ShieldCheck, description: '清理已确认的冗余字段，保留推理、图片与工具输出。' },
	{ key: 'deep', name: '深度精简', icon: Zap, description: '移除推理、历史副本和内嵌媒体，缩短大段工具输出。' },
	{ key: 'custom', name: '自定义', icon: Settings2, description: '按规则或单条记录调整。切换方案会重置手动选择。' }
] as const

export function ArchiveView({ file, result, active }: { file: File; result: SessionParseResult; active: boolean }) {
	const archive = useArchive(file, result)
	const { scan, rows, draft, prepared, busy, error, run } = archive
	const [raw, setRaw] = useState(false)
	const [filter, setFilter] = useState('')
	const [showRules, setShowRules] = useState(false)
	const [showLargest, setShowLargest] = useState(false)
	const [changed, setChanged] = useState(false)
	const [target, setTarget] = useState<{ id: string }>()
	const [matched, setMatched] = useState<Set<string> | null>(null)
	const [turn, setTurn] = useState(0)
	const [tool, setTool] = useState('')
	const [min, setMin] = useState(0)
	const [gzip, setGzip] = useState(false)
	const panel = useRef<HTMLDivElement>(null)
	const stats = useMemo(() => breakdown(rows, file.size), [rows, file])
	const toolOptions = useMemo(() => {
		const tools = [...new Set(rows.flatMap(r => (r.toolName ? [r.toolName] : [])))].sort()
		return [{ value: '', label: '全部工具' }, ...tools.map(name => ({ value: name, label: name }))]
	}, [rows])
	const turnOptions = useMemo(
		() => [{ value: '0', label: '全部回合' }, ...Array.from({ length: scan?.turnCount ?? 0 }, (_, i) => ({ value: String(i + 1), label: 'Turn ' + (i + 1) }))],
		[scan]
	)
	const events = useMemo(() => archiveEvents(rows, result.trajectory, raw), [rows, result, raw])
	const explorer = useMemo(() => ({ ...result, trajectory: events }), [result, events])
	const metrics = useMemo(() => new Map(rows.map(row => [row.id, { bytes: row.byteSize, after: prepared?.sizes.get(row.sequence) }])), [rows, prepared])
	const scope = useMemo(
		() =>
			rows.filter(row => {
				if ((turn && turn !== row.turn) || (tool && tool !== row.toolName) || min > row.byteSize) return false
				if (filter === 'sensitive') return row.actions.includes('redact')
				if (filter === 'image' || filter === 'media') return row.media.some(m => m.type.startsWith('image/') === (filter === 'image'))
				return !filter || filter === category(row)
			}),
		[rows, turn, tool, min, filter]
	)
	const visible = useMemo(
		() =>
			!changed && scope.length === rows.length
				? undefined
				: new Set(scope.filter(r => !changed || (prepared ? prepared.sizes.has(r.sequence) : draft?.plan.has(r.sequence))).map(r => r.id)),
		[changed, scope, rows, draft, prepared]
	)
	const batch = useMemo(() => (matched ? rows.filter(r => matched.has(r.id)) : scope), [matched, rows, scope])
	const byId = useMemo(() => new Map(rows.map(r => [r.id, r])), [rows])
	function clear() {
		setFilter('')
		setChanged(false)
		setTool('')
		setMin(0)
		setTurn(0)
	}
	function locate(row: Entry) {
		clear()
		setTarget({ id: row.id })
		panel.current?.scrollIntoView({ block: 'nearest' })
	}
	if (!scan || !draft)
		return (
			<section className={css.placeholder}>
				{error ? (
					<>
						<p>{error}</p>
						<button onClick={archive.reset}>重新分析</button>
					</>
				) : (
					<>
						<LoaderCircle className='animate-spin' size={20} />
						正在分析本地快照 · {Math.round(progressRatio(archive.progress, file.size))}% <button onClick={archive.cancel}>取消</button>
					</>
				)}
			</section>
		)
	const saved = prepared ? file.size - prepared.blob.size : 0
	const selected = presetDescription(draft.preset)
	const sensitive = rows.filter(row => row.actions.includes('redact')).length
	const edited = prepared?.sizes.size ?? draft.plan.size
	const mediaCount = rows.reduce(
		(n, row) => (row.media.length ? n + mediaRemoved(row, draft.plan.get(row.sequence) ?? [], draft.keep.get(row.sequence)).filter(Boolean).length : n),
		0
	)
	return (
		<section className={css.archive}>
			<div className={css.top}>
				<div className={css.line}>
					<div className={css.size}>
						<span>{formatBytes(file.size)}</span>
						<ArrowRight size={17} />
						<strong>{prepared ? formatBytes(prepared.blob.size) : '计算中…'}</strong>
						{prepared && (
							<b className={saved < 0 ? css.warning : css.good}>
								{saved < 0 ? '增加' : '节省'} {formatBytes(Math.abs(saved))} · {progressRatio(Math.abs(saved), file.size).toFixed(1)}%
							</b>
						)}
					</div>
					<div className={css.export}>
						{busy && busy !== '计算体积' && <button onClick={archive.cancel}>取消</button>}
						<label>
							<input type='checkbox' checked={gzip} onChange={e => setGzip(e.target.checked)} /> Gzip
						</label>
						<button className={css.primary} disabled={!!busy || !prepared} onClick={() => archive.verify(gzip)}>
							{busy ? <LoaderCircle className='animate-spin' size={15} /> : <ShieldCheck size={15} />}
							{busy || '检查并导出'}
						</button>
					</div>
				</div>
				<div className={css.stack} aria-label='原始文件体积构成'>
					{categories.map(
						c =>
							stats.bytes[c.key] > 0 && (
								<button
									key={c.key}
									aria-label={'筛选' + c.label}
									title={c.label + ' · ' + formatBytes(stats.bytes[c.key])}
									style={{ width: progressRatio(stats.bytes[c.key], file.size) + '%', background: c.color }}
									onClick={() => setFilter(filter === c.key ? '' : c.key)}
								/>
							)
					)}
				</div>
				<div className={css.legend}>
					{categories.map(
						c =>
							stats.bytes[c.key] > 0 && (
								<button aria-pressed={filter === c.key} key={c.key} onClick={() => setFilter(filter === c.key ? '' : c.key)}>
									<i style={{ background: c.color }} />
									{c.label} {c.key === 'image' ? stats.count + ' 份 · ' : ''}
									{formatBytes(stats.bytes[c.key])}
								</button>
							)
					)}
				</div>
				<div className={css.switches}>
					<div className={css.presets}>
						{presets.map(({ key, icon: Icon, name }) => (
							<button
								key={key}
								aria-pressed={key === draft.preset}
								onClick={() => {
									setShowRules(key === 'custom')
									if (draft.preset !== key) archive.preset(key)
								}}>
								<Icon size={15} />
								{name}
							</button>
						))}
					</div>
					<button aria-expanded={showRules} onClick={() => setShowRules(!showRules)}>
						调整规则 <ChevronDown size={13} />
					</button>
					<button aria-expanded={showLargest} onClick={() => setShowLargest(!showLargest)}>
						最大记录 <ChevronDown size={13} />
					</button>
					<button disabled={!!busy} title='逐字节压缩导入时的原始 JSONL，不应用任何裁剪' onClick={() => run({ type: 'gzip' })}>
						<HardDrive size={14} />
						原件 Gzip
					</button>
					<button disabled={!!busy} title='从原件导出可见对话，不含附件，未应用裁剪或脱敏' onClick={() => run({ type: 'markdown', events: result.trajectory })}>
						<FileText size={14} />
						仅对话 MD
					</button>
				</div>
				<p>
					{selected} 精简副本用于复盘，不覆盖原件。原件 Gzip 和对话 MD 不应用裁剪。{saved < 0 && ' 归档说明大于节省量，建议用原件 Gzip。'}
				</p>
				{filter === 'image' && (
					<div className={css.imageTools}>
						<b>图片 · {stats.count} 份</b> <span>同图在不同位置各计一份 · 当前 {batch.length} 条记录</span>
						<button onClick={() => archive.media(batch, false)}>移除筛选内图片</button>
						<button onClick={() => archive.media(batch, true)}>保留筛选内图片</button>
					</div>
				)}
				{showRules && <RulePanel archive={archive} scope={batch} />}
				{showLargest && (
					<div className={css.ranking}>
						{stats.largest.map((r, i) => (
							<button key={r.id} onClick={() => locate(r)}>
								<span>
									{i + 1}　L{r.line} · {r.label}　{r.detail}
								</span>
								<b>{formatBytes(r.byteSize)}</b>
							</button>
						))}
					</div>
				)}
			</div>
			{error && (
				<p role='alert' className={css.warning}>
					{error} <button onClick={archive.reset}>重新分析</button>
				</p>
			)}
			<div className={css.filters}>
				<button aria-pressed={!raw} onClick={() => setRaw(false)}>
					执行轨迹
				</button>
				<button aria-pressed={raw} onClick={() => setRaw(true)}>
					原始记录
				</button>
				<div className={css.menus}>
					<SelectMenu compact ariaLabel='筛选回合' value={String(turn)} options={turnOptions} onChange={v => setTurn(Number(v))} />
					<SelectMenu compact ariaLabel='筛选工具' value={tool} options={toolOptions} onChange={setTool} />
					<SelectMenu compact ariaLabel='最小记录大小' value={String(min)} options={sizeOptions} onChange={v => setMin(Number(v))} />
				</div>
				{!!sensitive && (
					<button className={css.warning} aria-pressed={filter === 'sensitive'} onClick={() => setFilter(filter === 'sensitive' ? '' : 'sensitive')}>
						疑似凭据 {sensitive}
					</button>
				)}
				{!!stats.count && (
					<button aria-pressed={filter === 'image'} onClick={() => setFilter(filter === 'image' ? '' : 'image')}>
						<ImageIcon size={13} />
						图片 {stats.count}
					</button>
				)}
				{(changed || filter || turn > 0 || tool || min > 0) && <button onClick={clear}>清除筛选</button>}
			</div>
			<div ref={panel}>
				<TraceExplorer
					result={explorer}
					file={file}
					active={active}
					onMatches={setMatched}
					metrics={metrics}
					filter={visible}
					target={target}
					tools={
						<button aria-pressed={changed} onClick={() => setChanged(!changed)}>
							仅看裁剪
						</button>
					}
					footer={
						<>
							<span>
								{formatNumber(rows.length)} 条 · 调整 {edited} 条 · 移除媒体 {mediaCount} 份
							</span>
							{!!scan.invalidRecords && <span>保留 {scan.invalidRecords} 条损坏记录</span>}
						</>
					}
					inspector={(event, close) => <ArchiveInspector key={event.id} row={byId.get(event.id)!} archive={archive} close={close} locate={locate} />}
				/>
			</div>
			{active && archive.verified && <Review archive={archive} />}
		</section>
	)
}
const progressRatio = (value: number, total: number) => (total ? (value / total) * 100 : 0)
const presetDescription = (key: Preset) => presets.find(p => p.key === key)?.description
