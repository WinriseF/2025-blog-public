import { useMemo, useState } from 'react'
import { Copy, FileDiff, X } from 'lucide-react'
import { Marked } from 'marked'
import DOMPurify from 'dompurify'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import type { FileAudit, FileChange, TraceEvent } from '@/lib/codex-session/types'
import { CodexPatchModal } from '../codex-patch-viewer'
import { ToolDetails } from '../detail-panel'
import { formatDate, formatDurationMs, formatNumber } from '../format'
import { useInspection } from './use-trace-reader'
import css from './trajectory.module.css'

// Imported logs are untrusted. No embedded HTML, navigation or remote media.
const markdown = new Marked({
	renderer: {
		html: () => '',
		image: () => '[图片]',
		link(token) {
			return this.parser.parseInline(token.tokens)
		}
	}
})
function Reply({ text }: { text: string }) {
	const html = useMemo(
		() =>
			DOMPurify.sanitize(markdown.parse(text, { async: false }), {
				ALLOWED_TAGS: 'p strong em code pre blockquote ul ol li br del h1 h2 h3 h4 h5 h6 table thead tbody tr td th hr'.split(' '),
				ALLOWED_ATTR: []
			}),
		[text]
	)
	return <div className={css.markdown} dangerouslySetInnerHTML={{ __html: html }} />
}

const tabLabels = { overview: '概览', input: '输入', output: '输出', raw: '原始记录' }
type InspectorTab = keyof typeof tabLabels

export function Inspector({ file, event, audit, inferredModel, close }: { file: File; event: TraceEvent; audit: FileAudit; inferredModel?: string; close: () => void }) {
	const { data, loading } = useInspection(file, event)
	const [tab, setTab] = useState<InspectorTab>('overview')
	const [change, setChange] = useState<FileChange>()
	const { step, tool } = event
	const changes = useMemo(() => {
		if (!tool || (tool.parentCallId && tool.normalizedName !== 'apply_patch')) return []
		const lines = new Set(event.refs.map(r => r.line))
		return audit.changes.filter(c => c.patches.some(p => (p.callId && p.callId === tool.callId) || (p.sourceRef && lines.has(p.sourceRef.line))))
	}, [audit, event, tool])
	const tabs: InspectorTab[] = ['overview']
	if (data?.input) tabs.push('input')
	if (data?.output) tabs.push('output')
	tabs.push('raw')
	const body = tab === 'overview' ? data?.message || event.preview : data?.[tab]
	return (
		<aside className={css.inspector} aria-label='执行记录详情' data-kind={event.kind}>
			<header>
				<b className={css.badge}>{event.kind}</b>
				<strong className='truncate'>{tool?.name ?? (event.turn ? 'Turn ' + event.turn : 'Session')}</strong>
				<button aria-label='关闭详情' onClick={close}>
					<X />
				</button>
			</header>
			<nav>
				{tabs.map(t => (
					<button key={t} aria-pressed={t === tab} onClick={() => setTab(t)}>
						{tabLabels[t]}
					</button>
				))}
				{body && (
					<button className='ml-auto' aria-label='复制内容' onClick={() => void copyToClipboard(body)}>
						<Copy />
					</button>
				)}
			</nav>
			<div className={css.inside} key={tab}>
				{loading && <p>正在读取记录…</p>}
				{tab === 'overview' && (
					<>
						<p className='text-secondary mb-3 text-xs'>
							{formatDate(event.timestamp)} · L{event.refs[0].line}
						</p>
						{step && (
							<div className={css.usage}>
								<span>{step.model ?? (inferredModel ? inferredModel + '（压缩用量，按回合推断）' : '模型步骤')}</span>
								<span>步骤跨度 {formatDurationMs(step.spanMs)}</span>
								<span>Output {formatNumber(step.outputTokens)}</span>
								<span>其中推理 {formatNumber(step.reasoningOutputTokens)}</span>
							</div>
						)}
						{data?.attachments.map((name, index) => (
							<p className='text-secondary mb-2 text-xs' key={index}>
								附件 {index + 1} · {name}
							</p>
						))}
						{changes.map(c => (
							<button key={c.key} className='text-brand mb-2 flex max-w-full items-center gap-2 text-xs' onClick={() => setChange(c)}>
								<FileDiff size={14} />
								<span className='truncate'>{c.path}</span> +{c.additions} −{c.deletions}
							</button>
						))}
					</>
				)}
				{tool?.parentCallId && tab === 'output' && <p className='text-secondary mb-2 text-xs'>关联的执行批次输出，可能包含其他子调用。</p>}
				{body && (tab === 'overview' && event.kind === 'assistant' && body.length < 60000 ? <Reply text={body} /> : <pre>{body}</pre>)}
				{tab === 'overview' && tool && <ToolDetails tool={tool} />}
			</div>
			{change && <CodexPatchModal file={change} onClose={() => setChange(undefined)} />}
		</aside>
	)
}
