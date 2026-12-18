'use client'

import { useState } from 'react'
import { projectLabel } from '@/lib/codex-session/collection'
import type { SessionCollectionAnalytics } from '@/lib/codex-session/types'
import { formatBytes, formatNumber } from './format'
import { MetricHelp, MetricSwitch } from './metric-help'

const compactNumber = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 })
const options = { total: 'Token', bytes: '文件大小', count: 'Session 数' }

type Mode = keyof typeof options
type Props = {
	analytics: SessionCollectionAnalytics
	selected?: string
	onSelect: (key?: string) => void
}

function topProjects({ projects, fileProjects }: SessionCollectionAnalytics, mode: Mode, selected?: string) {
	if (mode === 'total') return projects.slice(0, 12).map(p => ({ key: p.key, label: projectLabel(p.key), value: p.total }))

	const rows = []
	let other = 0
	for (const project of fileProjects) {
		if (selected && project.key !== selected) other += project[mode]
		else rows.push({ key: project.key, label: projectLabel(project.key), value: project[mode] })
	}
	if (other) rows.push({ key: '', label: '其他主项目', value: other })
	return rows.sort((a, b) => b.value - a.value || a.key.localeCompare(b.key)).slice(0, 12)
}

export default function ProjectChart({ analytics, selected, onSelect }: Props) {
	const [mode, setMode] = useState<Mode>('total')
	const visible = topProjects(analytics, mode, selected)
	const format = mode === 'bytes' ? formatBytes : mode === 'count' ? formatNumber : compactNumber.format
	const maximum = Math.max(visible[0]?.value ?? 0, 1)
	return (
		<section className='border-border min-w-0 border-y py-3'>
			<div className='mb-2 flex flex-wrap items-center justify-between gap-2 px-1'>
				<h2 className='flex items-center gap-1 font-semibold'>
					项目分布
					<MetricHelp label='项目分布'>
						{mode === 'total'
							? '按模型步骤所属项目汇总 Token，显示前 12 个项目。'
							: '每份文件只计入一个主项目，优先使用会话工作目录，缺失时取模型步骤最多的项目。筛选后，曾涉及所选项目但主项目不同的文件归入其他主项目。显示前 12 项。'}
					</MetricHelp>
				</h2>
				<MetricSwitch options={options} value={mode} onChange={setMode} />
			</div>
			{!visible.length ? (
				<div className='text-secondary flex h-72 items-center justify-center text-xs'>
					{mode === 'total' ? '没有可按项目归属的 Token 样本' : '没有匹配的文件'}
				</div>
			) : (
				<div className='px-1 py-1'>
					{visible.map(({ key, label, value }) => (
						<button
							type='button'
							key={key}
							disabled={!key}
							aria-pressed={key === selected}
							onClick={() => onSelect(key === selected ? undefined : key)}
							className='enabled:hover:text-brand aria-pressed:text-brand grid w-full min-w-0 grid-cols-[minmax(0,1fr)_minmax(60px,1fr)_5rem] items-center gap-2 py-1.5 text-left text-xs'
							title={(key || label) + ' · ' + formatNumber(value) + (mode === 'bytes' ? ' B' : ' ' + options[mode])}>
							<span className='truncate font-medium'>{label}</span>
							<span className='bg-border/45 h-3 overflow-hidden rounded-full'>
								<span className='bg-brand block h-full rounded-full' style={{ width: value ? Math.max((value / maximum) * 100, 0.8) + '%' : '0' }} />
							</span>
							<span className='text-secondary text-right font-mono text-[11px] tabular-nums'>{format(value)}</span>
						</button>
					))}
				</div>
			)}
		</section>
	)
}
