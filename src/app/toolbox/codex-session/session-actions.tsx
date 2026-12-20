import { useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { LocalButton, LocalFileActions } from '@/components/local-file-actions'
import type { LocalAccess } from '@/hooks/use-local-files'
import { cacheBudget, cacheStats, clearStatistics } from '@/lib/codex-session/statistics-cache'
import type { CacheReport } from '@/lib/codex-session/types'
import { cn } from '@/lib/utils'
import { formatBytes } from './format'

type ActionsProps = { access: LocalAccess; report?: CacheReport; rebuild?: () => void; children?: ReactNode; importing: boolean }
export function SessionActions({ access, report, rebuild, children, importing }: ActionsProps) {
	const { busy } = access
	const checked = report ? report.hits + report.parsed : 0
	const [stats, setStats] = useState<{ count: number; bytes: number } | null>()
	const [clearing, setClearing] = useState(false)
	useEffect(() => {
		let active = true
		void cacheStats()
			.catch(() => null)
			.then(value => {
				if (active) setStats(value)
			})
		return () => {
			active = false
		}
	}, [report])
	async function clear() {
		setClearing(true)
		try {
			setStats(await clearStatistics())
			toast.success('已清空统计缓存，当前分析结果保留')
		} catch {
			toast.error('无法清空统计缓存')
		} finally {
			setClearing(false)
		}
	}
	return (
		<div className='flex min-w-0 flex-col gap-2'>
			<LocalFileActions access={access} layout={rebuild ? 'toolbar' : 'panel'} accept='.jsonl,.jsonl.gz,.jsonl.zst,application/x-ndjson'>
				{children}
			</LocalFileActions>
			<details className={cn('text-secondary text-xs', rebuild && 'lg:self-end lg:text-right')}>
				<summary className='hover:text-brand cursor-pointer'>
					统计缓存{stats && ' · ' + formatBytes(stats.bytes)}
					{report &&
						!report.unavailable &&
						checked > 0 &&
						' · 命中 ' + report.hits + ' / ' + checked + '（' + Math.round((report.hits / checked) * 100) + '%）'}
				</summary>
				<div className='mt-2 flex max-w-sm flex-col gap-2 leading-5'>
					<p>
						{stats
							? stats.count + ' 条 · ' + formatBytes(stats.bytes) + ' / ' + cacheBudget / 1e6 + ' MB'
							: stats === null
								? '本地统计缓存不可用'
								: '正在读取统计缓存…'}
						{report?.unavailable && ' · 本次未写入'}
					</p>
					{report && (
						<p>
							缓存命中 {report.hits} · 内存复用 {report.memory} · 新解析 {report.parsed}
							{report.recovered ? ' · 自动重试成功 ' + report.recovered + ' 个' : null}
						</p>
					)}
					<p>仅在本机缓存统计、文件名、项目路径和会话 ID。目录需重新拖入。</p>
					<div className={cn('flex flex-wrap gap-2', rebuild ? 'lg:justify-end' : 'justify-center')}>
						{rebuild && (
							<LocalButton disabled={clearing || busy || importing} onClick={rebuild}>
								强制重新解析
							</LocalButton>
						)}
						<LocalButton disabled={clearing || importing || !stats?.count} onClick={clear}>
							清空统计缓存
						</LocalButton>
					</div>
				</div>
			</details>
		</div>
	)
}
