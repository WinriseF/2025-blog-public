import type { ConversationPage } from '@winrisef/codex-session/audit'
import { ArrowLeft, ArrowRight, BookOpen } from 'lucide-react'
import type { ImportProgress, SessionSummary } from '@/lib/codex-session/types'
import { formatBytes, formatDate, formatNumber, formatPercent, formatUsd } from './format'

type Reading = { loading: boolean; next: () => void; audit: () => void }
export function DetailPreview({
	session,
	progress,
	back,
	page,
	reading
}: {
	session: SessionSummary
	progress?: ImportProgress
	back: () => void
	page?: ConversationPage
	reading?: Reading
}) {
	const { meta, source, estimate, requestCount } = session
	const read = progress?.decoded ?? progress?.bytesRead ?? 0
	const size = session.decodedBytes
	const stats = [
		['Token', session.tokens === undefined ? '未记录' : formatNumber(session.tokens)],
		['模型步骤', formatNumber(requestCount)],
		['推理 Token / Output', formatPercent(session.activity.reasoningShareOfOutput)],
		['工具调用步骤率', formatPercent(session.activity.toolRequestRate)],
		['API 等价费用估算', estimate?.priced ? formatUsd(estimate.cost) + ' · ' + formatNumber(estimate.priced) + ' 步' : '不可用'],
		['日志记录', formatNumber(source.recordCount)]
	]
	return (
		<section aria-label='会话摘要' className='max-sm:px-4'>
			<header className='flex flex-wrap items-start justify-between gap-4'>
				<div className='min-w-0'>
					<h1 className='text-lg font-semibold break-all'>{source.name}</h1>
					<p className='text-secondary mt-2 text-xs'>
						{formatDate(meta.startedAt)} 至 {formatDate(meta.endedAt)} · {meta.models.join(' / ') || '未知模型'}
					</p>
				</div>
				<button type='button' className='border-border hover:text-brand flex items-center gap-2 rounded-lg border px-3 py-2 text-xs' onClick={back}>
					<ArrowLeft size={14} /> {reading ? '返回时间线' : '取消并返回'}
				</button>
			</header>
			<dl className='border-border my-6 grid grid-cols-2 gap-4 border-y py-4 md:grid-cols-3'>
				{stats.map(([label, value]) => (
					<div key={label}>
						<dt className='text-secondary text-xs'>{label}</dt>
						<dd className='mt-1 font-semibold tabular-nums'>{value}</dd>
					</div>
				))}
			</dl>
			{session.scope === 'possibly-inherited' && <p className='mb-3 text-xs text-amber-600'>累计用量可能包含继承的会话历史。</p>}
			{reading ? (
				<div className='flex flex-wrap items-center justify-between gap-3'>
					<span className='text-secondary text-xs'>尚未运行完整审计</span>
					<button type='button' onClick={reading.audit} className='bg-brand rounded-lg px-4 py-2 text-xs font-medium text-white'>
						打开完整审计
					</button>
				</div>
			) : (
				<>
					<div className='flex flex-wrap justify-between gap-2 text-xs'>
						<span>{size && read >= size ? '正在关联命令和文件记录…' : '正在解析完整轨迹…'}</span>
						<span className='text-secondary tabular-nums'>
							{formatBytes(read)} / {formatBytes(size)} · 原文件 {formatBytes(source.size)}
						</span>
					</div>
					<progress aria-label='完整审计进度' className='accent-brand mt-3 h-1.5 w-full' value={read} max={size || 1} />
				</>
			)}
			{page && <ConversationPreview key={page.through} page={page} />}
			{reading && !page?.end && (
				<div className='mt-4 flex justify-center'>
					<button
						className='text-brand border-border inline-flex items-center gap-1 rounded-lg border px-4 py-2 text-sm disabled:opacity-60'
						disabled={reading.loading}
						onClick={reading.next}>
						{reading.loading ? '正在读取…' : '继续阅读'}
						<ArrowRight size={14} />
					</button>
				</div>
			)}
		</section>
	)
}

export function ConversationPreview({ page }: { page: ConversationPage }) {
	return (
		<section aria-label='对话速览' className='border-border bg-background/25 mt-5 min-w-0 rounded-xl border p-4'>
			<header className='flex flex-wrap items-center justify-between gap-2'>
				<h2 className='inline-flex items-center gap-2 text-sm font-semibold'>
					<BookOpen className='text-brand' size={16} />
					对话速览
				</h2>
				<span className='text-secondary text-xs'>
					消息节选 · 已读至第 {formatNumber(page.through)} 行{page.end ? ' · 已到末尾' : ''}
				</span>
			</header>
			<div className='mt-3 max-h-[48vh] overflow-y-auto overscroll-contain'>
				{!page.messages.length && <p className='text-secondary py-4 text-sm'>本页无对话</p>}
				{page.messages.map(m => (
					<article key={m.line} className='border-border border-t py-3'>
						<div className='mb-1 flex items-center gap-2 text-xs'>
							<span className={m.role === 'user' ? 'text-brand font-semibold' : 'font-semibold'}>{m.role === 'user' ? '用户' : 'Codex'}</span>
							<span className='text-secondary font-mono'>L{m.line}</span>
						</div>
						<p className='text-sm leading-6 [overflow-wrap:anywhere] break-words whitespace-pre-wrap'>{m.text}</p>
					</article>
				))}
			</div>
			{!!page.skipped && <p className='text-secondary mt-2 text-xs'>已跳过 {page.skipped} 条过大或异常记录。</p>}
		</section>
	)
}
