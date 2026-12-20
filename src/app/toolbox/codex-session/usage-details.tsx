import { collectionInfo } from '@winrisef/codex-session/analytics'
import { useMemo, useState } from 'react'
import type { CollectionView } from '@/lib/codex-session/collection'
import type { SessionSummary } from '@/lib/codex-session/types'
import { downloadBlob } from '@/lib/download-blob'
import catalog from '@/config/codex-api-pricing.json'
import { formatBytes, formatNumber, formatShare, formatUsd } from './format'

type Props = {
	usage: NonNullable<CollectionView['usage']>
	sessions: SessionSummary[]
	onSelect: (session: SessionSummary) => void
}

export function UsageDetails({ usage, sessions, onSelect }: Props) {
	const [daily, setDaily] = useState(false)
	const { total, models, days } = usage
	const { missing, decoded, related, parents } = useMemo(() => collectionInfo(sessions), [sessions])
	const rows = daily ? days : models
	function download() {
		const data = { priceDate: catalog.verifiedOn, scope: 'matched steps only', total, models: Object.fromEntries(models), days: Object.fromEntries(days) }
		downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), 'codex-usage.json')
	}
	return (
		<section className='text-secondary mt-4 space-y-2 text-xs'>
			<details>
				<summary className='cursor-pointer leading-6'>
					<span className='text-primary font-medium'>模型与每日用量</span> · API 等价费用 {total.priced ? formatUsd(total.cost) : '不可用'} · 已计价{' '}
					{formatNumber(total.priced)} / {formatNumber(total.steps)} 步
				</summary>
				<div className='my-3 flex flex-wrap items-center gap-4'>
					{['按模型', '按日期'].map((label, i) => (
						<button key={label} type='button' className='aria-pressed:text-brand' aria-pressed={daily === !!i} onClick={() => setDaily(!!i)}>
							{label}
						</button>
					))}
					<button type='button' className='text-brand ml-auto' onClick={download}>
						导出汇总 JSON
					</button>
				</div>
				<div className='max-h-72 overflow-auto'>
					<table className='w-full text-right whitespace-nowrap tabular-nums [&_td]:p-2 [&_th]:p-2'>
						<thead>
							<tr>
								<th className='text-left'>{daily ? '日期' : '模型'}</th>
								<th>Token</th>
								<th>Input</th>
								<th>缓存率</th>
								<th>Output</th>
								<th>已计价 / 步骤</th>
								<th>费用估算</th>
							</tr>
						</thead>
						<tbody>
							{rows.map(([name, row]) => (
								<tr key={name} className='border-border border-t'>
									<td className='text-primary text-left'>{name || '未知'}</td>
									<td>{formatNumber(row.tokens)}</td>
									<td>{formatNumber(row.input)}</td>
									<td>{formatShare(row.cached, row.input)}</td>
									<td>{formatNumber(row.output)}</td>
									<td>
										{formatNumber(row.priced)} / {formatNumber(row.steps)}
									</td>
									<td>{row.priced ? formatUsd(row.cost) : '—'}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
				{sessions.some(s => s.decodedBytes !== s.source.size) && <p className='mt-2'>解压后 {formatBytes(decoded)}</p>}
				<p className='mt-2 leading-5'>
					按 {catalog.verifiedOn} 的 Standard 文本价格估算，仅计可核实的步骤，非实际账单。
				</p>
			</details>
			{missing > 0 && <p>{missing} 份未记录 Token</p>}
			{related.length > 0 && (
				<details>
					<summary className='cursor-pointer leading-5'>
						会话关系 · {related.length} 份可能继承历史 · 涉及 {formatNumber(total.inherited)} 个步骤 Token
					</summary>
					<p className='my-2'>继承用量可能重复统计。仅关联唯一匹配的父会话。</p>
					<div className='max-h-52 overflow-auto'>
						{related.map(s => {
							const parent = s.parentId && parents.get(s.parentId)
							return (
								<div key={s.key} className='border-border flex flex-wrap gap-2 border-t py-2 break-all'>
									{parent && parent !== s ? (
										<button className='text-brand text-left' onClick={() => onSelect(parent)}>
											{parent.key}
										</button>
									) : (
										<span>{s.parentId ? '父会话未唯一匹配' : '未记录父 ID'}</span>
									)}
									<span>→</span>
									<button className='text-brand text-left' onClick={() => onSelect(s)}>
										{s.key}
									</button>
								</div>
							)
						})}
					</div>
				</details>
			)}
		</section>
	)
}
