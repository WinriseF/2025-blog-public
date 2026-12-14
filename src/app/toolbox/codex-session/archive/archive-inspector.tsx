import { useEffect, useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, ImageOff, X } from 'lucide-react'
import type { SessionCompressionRecord as Entry } from '@/lib/codex-session/types'
import { dropRules, mediaRemoved, rules } from '@/lib/codex-session/archive/rules'
import { formatBytes } from '../format'
import trace from '../trajectory/trajectory.module.css'
import css from './archive.module.css'
import type { Archive } from './use-archive'

export function ArchiveInspector({ row, archive, close, locate }: { row: Entry; archive: Archive; close: () => void; locate: (row: Entry) => void }) {
	const { draft, run, prepared, preview } = archive
	const [tab, setTab] = useState('裁剪')
	const [index, setIndex] = useState(0)
	const [broken, setBroken] = useState(false)
	const seq = row.sequence
	const file = row.media[index]
	const image = file?.type.startsWith('image/') ? index : undefined
	useEffect(() => {
		setBroken(false)
		if (prepared) run({ type: 'inspect', sequence: seq, image })
	}, [prepared, seq, run, image])
	const selected = draft?.plan.get(seq) ?? []
	const dropped = selected.some(rule => dropRules.has(rule))
	const preserved = !mediaRemoved(row, selected, draft?.keep.get(seq))[index]
	const after = prepared?.sizes.get(seq) ?? row.byteSize
	const related = archive.rows.filter(
		other => other !== row && ((row.callId && row.callId === other.callId) || other.mirrorOf === seq || row.mirrorOf === other.sequence)
	)
	return (
		<aside className={trace.inspector} aria-label='裁剪详情'>
			<header>
				<strong className='truncate'>{row.label}</strong>
				<span className='text-secondary text-xs'>L{row.line}</span>
				<button aria-label='关闭详情' onClick={close}>
					<X />
				</button>
			</header>
			<nav>
				{['裁剪', '对比', '原始记录'].map(name => (
					<button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
						{name}
					</button>
				))}
			</nav>
			<div className={trace.inside} key={tab}>
				<div className={css.sizes}>
					{formatBytes(row.byteSize)}
					<ArrowRight size={13} />
					<b>{prepared ? formatBytes(after) : '计算中…'}</b>
				</div>
				{tab === '裁剪' ? (
					<>
						{file && (
							<div className={css.media}>
								<div className={css.line}>
									<button disabled={!index} aria-label='上一个附件' onClick={() => setIndex(index - 1)}>
										<ChevronLeft />
									</button>
									<span>
										{index + 1} / {row.media.length} · {file.type} · {formatBytes(file.bytes)}
									</span>
									<button disabled={index + 1 >= row.media.length} aria-label='下一个附件' onClick={() => setIndex(index + 1)}>
										<ChevronRight />
									</button>
								</div>
								{image !== undefined &&
									(preview?.image && !broken ? (
										<img src={preview.image} alt={'第 ' + (index + 1) + ' 张内嵌图片'} onError={() => setBroken(true)} />
									) : (
										<p>
											<ImageOff size={15} />
											{!preview ? '读取图片中…' : '图片过大、格式不支持或数据不完整'}
										</p>
									))}
								<label title='保留单张会取消本条的整条删除和历史清理'>
									<input type='checkbox' checked={preserved} onChange={e => archive.media([row], e.target.checked, index)} />
									保留此附件
								</label>
								{(dropped || selected.includes('compaction-history')) && <p>保留单个附件会取消当前记录的整条删除或历史清理。</p>}
							</div>
						)}
						{row.actions.includes('redact') && <p className={css.warning}>检测到疑似凭据。分享前请核对原文和其他副本。</p>}
						{row.actions.map(ruleId => (
							<label className={css.action} key={ruleId}>
								<input type='checkbox' checked={selected.includes(ruleId)} onChange={e => archive.change(ruleId, e.target.checked, [row])} />
								<span>
									{rules[ruleId][0]}
									<small>{rules[ruleId][1]}</small>
								</span>
							</label>
						))}
						{!row.actions.length && <p>无法解析的行会原样保留。</p>}
						{related.length > 0 && (
							<div className='my-3'>
								<b>关联记录 · {related.length}</b>
								{dropped && <p className={css.warning}>仅删除当前行，可能丢失关联或保留副本。</p>}
								{related.map(entry => (
									<button key={entry.id} className={css.link} onClick={() => locate(entry)}>
										L{entry.line} · {entry.label}
									</button>
								))}
							</div>
						)}
						{row.detail && <pre>{row.detail}</pre>}
					</>
				) : !preview ? (
					<p>读取中…</p>
				) : (
					<>
						{tab === '对比' && (
							<>
								<b>精简后</b>
								<pre>{preview.after}</pre>
							</>
						)}
						<b>原始记录</b>
						<pre>{preview.before}</pre>
					</>
				)}
			</div>
		</aside>
	)
}
