'use client'

import { useState, type ReactNode } from 'react'
import { Copy, FolderInput, RotateCcw, X } from 'lucide-react'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import type { ImportProgress, DetailResult } from '@/lib/codex-session/types'
import { formatBytes, formatCompactNumber, formatDate, formatNumber, formatPercent } from './format'
import { MetricLabel } from './metric-help'

const sessionFolders = [
	{ platform: 'Windows', path: String.raw`%USERPROFILE%\.codex\sessions` },
	{ platform: 'macOS / Linux', path: '~/.codex/sessions' }
]

type SessionImportProps = {
	fileActions: ReactNode
	progress?: ImportProgress
	onCancel?: () => void
}

export function SessionImport({ fileActions, progress, onCancel }: SessionImportProps) {
	const [dragging, setDragging] = useState(false)
	const decodedOnly = progress?.decoded !== undefined && !progress.totalFiles
	const percent = progress?.totalBytes && !decodedOnly ? Math.min((progress.bytesRead / progress.totalBytes) * 100, 100) : 0

	return (
		<section className='mx-auto flex min-h-[480px] max-w-2xl flex-col justify-center px-4 py-6 max-sm:min-h-[calc(100dvh-8rem)]'>
			<div className='mb-6 text-center'>
				<h1 className='text-3xl font-semibold tracking-tight max-sm:text-2xl'>Codex Session 审计</h1>
				<p className='text-secondary mt-2 leading-6'>汇总 Token 用量和存储占用，查看每次会话的命令与文件读写记录。</p>
			</div>

			{progress ? (
				<div className='rounded-2xl border border-border bg-background/35 p-6 shadow-sm'>
					<div className='flex items-start justify-between gap-4'>
						<div className='min-w-0'>
							<p className='truncate font-medium'>{progress.currentName}</p>
							<p className='text-secondary mt-1 text-xs'>
								{progress.scanning ? `已发现 ${progress.totalFiles ?? 0} 个 JSONL 文件 · ` : progress.totalFiles ? `${progress.completedFiles ?? 0} / ${progress.totalFiles} 个文件 · ` : ''}
								{progress.scanning ? '正在读取文件信息' : decodedOnly ? `已解压 ${formatBytes(progress.decoded!)}` : `${formatBytes(progress.bytesRead)} / ${formatBytes(progress.totalBytes)}`}
								{!decodedOnly && progress.decoded !== undefined && ` · 当前已解压 ${formatBytes(progress.decoded)}`}
								{!!progress.records && ` · 已完成 ${progress.records.toLocaleString('zh-CN')} 条记录`}
								{!!progress.reusedFiles && ` · 复用 ${progress.reusedFiles} 个摘要`}
							</p>
						</div>
						<button type='button' onClick={onCancel} className='text-secondary hover:text-primary flex shrink-0 items-center gap-1 rounded-full border border-border px-3 py-1.5 text-xs transition'>
							<X size={14} /> 取消
						</button>
					</div>
					<div className='mt-5 h-2 overflow-hidden rounded-full bg-border/50'>
						<div className={decodedOnly ? 'bg-brand h-full animate-pulse' : 'bg-brand h-full rounded-full transition-[width] duration-150'} style={decodedOnly ? undefined : { width: `${percent}%` }} />
					</div>
					<p className='text-secondary mt-3 text-xs'>{progress.scanning ? '仅扫描文件名和元数据。' : '正在 Worker 中流式解析，页面仍可交互。'}</p>
				</div>
			) : (
				<div
					onDragEnter={() => setDragging(true)}
					onDragLeave={() => setDragging(false)}
					onDragOver={event => event.preventDefault()}
					onDrop={() => setDragging(false)}
					className={`flex flex-col items-center rounded-2xl border border-dashed px-6 py-8 text-center transition ${dragging ? 'border-brand bg-brand/10' : 'border-brand/35 bg-brand/5 hover:border-brand/65 hover:bg-brand/10'}`}>
					<span className='text-brand flex size-12 items-center justify-center rounded-xl bg-brand/10'>
						<FolderInput size={26} />
					</span>
					<span className='mt-3 text-lg font-semibold'>将 sessions 文件夹拖到这里</span>
					<p className='text-secondary mt-1 text-xs leading-5'>自动扫描子文件夹，也可单独导入 .jsonl、.jsonl.gz 或 .jsonl.zst 文件。</p>
					<div className='mt-5 [&>div]:items-center [&>div]:gap-3 [&>div>div]:justify-center'>{fileActions}</div>
				</div>
			)}

			<dl className='border-border mt-6 grid gap-y-4 text-center text-xs sm:grid-cols-2 sm:divide-x'>
				{sessionFolders.map(({ platform, path }) => (
					<div key={platform}>
						<dt className='text-secondary'>{platform} 默认目录</dt>
						<dd className='mt-1 flex items-center justify-center gap-1'>
							<code className='select-all'>{path}</code>
							<button
								type='button'
								aria-label={`复制 ${platform} 路径`}
								className='text-secondary hover:text-brand rounded p-1.5 transition-colors'
								onClick={() => void copyToClipboard(path, '已复制目录路径')}>
								<Copy size={13} />
							</button>
						</dd>
					</div>
				))}
			</dl>
		</section>
	)
}

type SessionOverviewProps = {
	result: DetailResult
	fileActions: ReactNode
}

export function SessionOverview({ result, fileActions }: SessionOverviewProps) {
	const tokenTotal = result.tokenUsage.status === 'available' ? formatCompactNumber(result.tokenUsage.total?.total) : '不可用'
	const { count, successful, failed } = result.commandStats
	const stats: Array<{ label: string; value: string; help?: string }> = [
		{ label: '关键命令', value: formatNumber(count) },
		{ label: '成功批次', value: formatNumber(successful) },
		{ label: '失败 / 中断批次', value: formatNumber(failed) },
		{ label: '读取文件', value: formatNumber(result.fileAudit.reads.length) },
		{ label: '修改文件', value: formatNumber(result.fileAudit.changes.length) },
		{ label: 'Token', value: tokenTotal, help: result.tokenUsage.totalSource === 'samples' ? '按去重后的模型步骤用量相加；缓存 Input 已包含在 Input 中。' : 'Session 记录的 Input 与 Output Token 总量；缓存 Input 已包含在 Input 中。' },
		{ label: '推理 Token / Output', value: formatPercent(result.activity.metrics.reasoningShareOfOutput), help: 'Reasoning Output Token 占全部 Output Token 的比例；工具调用参数属于非推理 Output。' },
		{ label: '工具耗时 / 回合耗时', value: formatPercent(result.activity.metrics.toolTimeShare), help: '可确认的工具执行时间区间并集，占 Session 累计回合耗时的比例。' }
	]

	return (
		<header className='border-b border-border pb-6'>
			<div className='grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_auto]'>
				<div className='min-w-0 max-w-3xl'>
					<p className='text-brand text-xs tracking-[0.2em] uppercase'>Codex Session</p>
					<div className='text-secondary mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs'>
						<span>{formatDate(result.meta.startedAt)} 至 {formatDate(result.meta.endedAt)}</span>
						<span>{result.meta.model ?? '未知模型'}</span>
					</div>
					{result.meta.cwd && <p className='text-secondary mt-2 truncate font-mono text-xs' title={result.meta.cwd}>{result.meta.cwd}</p>}
					<p className='text-secondary mt-1 text-xs wrap-anywhere' title={result.source.name}>{result.source.name}</p>
				</div>
				{fileActions}
			</div>

			<div className='mt-5 grid grid-cols-2 border-y border-border sm:grid-cols-4 lg:grid-cols-8'>
				{stats.map((item, index) => (
					<div key={item.label} className={`flex min-w-0 flex-col px-3 py-3 ${index > 0 ? 'lg:border-l lg:border-border' : ''}`}>
						<p className='text-secondary text-[11px]'><MetricLabel label={item.label} help={item.help} wrap /></p>
						<p className='mt-1 truncate text-base font-semibold' title={item.label === 'Token' ? formatNumber(result.tokenUsage.total?.total) : undefined}>{item.value}</p>
					</div>
				))}
			</div>

			{result.tokenUsage.scope === 'possibly-inherited' && (
				<div className='mt-4 flex items-center gap-2 border-l-2 border-amber-400 bg-amber-400/5 px-3 py-2 text-xs text-amber-600'>
					<RotateCcw size={14} /> 此 Session 来自 fork / subagent，累计 Token 可能包含继承前缀。
				</div>
			)}
		</header>
	)
}
