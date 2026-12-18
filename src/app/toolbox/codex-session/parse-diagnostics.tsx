import { useMemo } from 'react'
import { coverageKeys, emptyCoverage } from '@/lib/codex-session/collection'
import type { DetailResult, ParseCoverage, SessionSummary } from '@/lib/codex-session/types'
import { formatNumber } from './format'

const labels: Record<keyof ParseCoverage, string> = {
	opaqueExecs: '无法静态识别内部调用的 exec 记录',
	partialExecs: '已识别工具但部分参数未知的 exec 记录',
	unlinkedContinuations: '未关联到原任务的续接调用',
	unlinkedResults: '未关联到调用的工具结果',
	truncatedFields: '超出解析上限的字段'
}

export function hasCoverageGaps(coverage: ParseCoverage) {
	return coverageKeys.some(key => coverage[key] > 0)
}

export function ParseDiagnostics({ sessions, result }: { sessions: SessionSummary[]; result?: never } | { result: DetailResult; sessions?: never }) {
	const { counts, affected } = useMemo(() => {
		if (result) return { counts: result.coverage, affected: 0 }
		const counts = { ...emptyCoverage }
		let affected = 0
		for (const { coverage } of sessions) {
			if (hasCoverageGaps(coverage)) affected++
			for (const key of coverageKeys) counts[key] += coverage[key]
		}
		return { counts, affected }
	}, [sessions, result])
	const warnings = result?.diagnostics.filter(d => d.severity !== 'info') ?? []
	const gaps = coverageKeys.filter(key => counts[key] > 0)
	if (!gaps.length && !warnings.length) return null

	return (
		<details className='text-secondary mt-3 text-xs leading-5'>
			<summary className='cursor-pointer font-medium'>
				解析诊断
				{affected > 0 && ' · ' + formatNumber(affected) + ' 份文件存在解析限制'}
				{result && gaps.length > 0 && ' · 部分记录未完整解析或关联'}
				{warnings.length > 0 && ' · ' + formatNumber(warnings.length) + ' 个警告'}
			</summary>
			{gaps.length > 0 && (
				<>
					<p className='mt-2'>{sessions && '按当前筛选命中的整份文件统计。'}以下情况可能影响命令识别或工具耗时统计，不代表执行失败。</p>
					<ul>
						{gaps.map(key => (
							<li key={key}>
								{labels[key]} · {formatNumber(counts[key])}
							</li>
						))}
					</ul>
				</>
			)}
			{warnings.length > 0 && (
				<ul className='mt-2 list-inside list-disc break-words'>
					{warnings.slice(0, 10).map(d => (
						<li key={d.id}>
							{d.sourceRef && 'L' + d.sourceRef.line + ' · '}
							{d.message}
						</li>
					))}
					{warnings.length > 10 && <li>另有 {formatNumber(warnings.length - 10)} 个警告</li>}
				</ul>
			)}
		</details>
	)
}
