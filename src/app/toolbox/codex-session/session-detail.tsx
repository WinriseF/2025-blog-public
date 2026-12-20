'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { tokenMetrics } from '@winrisef/codex-session/analytics'
import { INIT_DELAY } from '@/consts'
import type { DetailResult } from '@/lib/codex-session/types'
import { ParseDiagnostics } from './parse-diagnostics'
import { CommandsView } from './commands-view'
import { TrajectoryView } from './trajectory/trajectory-view'
import { ArchiveView } from './archive/archive-view'
import { DetailPanel, type DetailSelection } from './detail-panel'
import { FilesView } from './files-view'
import { mergeFiles } from './file-tree'
import { SessionOverview } from './session-surface'
import { TokenView } from './token-view'

type TabId = 'activity' | 'commands' | 'files' | 'token' | 'archive'

type SessionDetailProps = {
	result: DetailResult
	file: File
	original: File
	targetLine?: number
	fileActions: ReactNode
}

export function SessionDetail({ result, file, original, targetLine, fileActions }: SessionDetailProps) {
	const shouldReduceMotion = useReducedMotion()
	const [tab, setTab] = useState<TabId>('activity')
	const [archiveOpened, setArchiveOpened] = useState(false)
	const [selection, setSelection] = useState<DetailSelection | null>(null)
	const fileCount = useMemo(() => {
		const keys = new Set(result.fileAudit.changes.map(item => item.key))
		for (const item of result.fileAudit.reads) keys.add(item.key)
		return keys.size
	}, [result.fileAudit])
	const files = useMemo(() => (tab === 'files' ? mergeFiles(result.fileAudit) : []), [tab, result.fileAudit])
	const tokens = useMemo(() => tokenMetrics(result.tokenUsage, result.inferredModels), [result])
	const tabs: Array<{ id: TabId; label: string; count?: number }> = [
		{ id: 'activity', label: '活动', count: result.activity.metrics.requestCount },
		{ id: 'commands', label: '命令', count: result.commandStats.count },
		{ id: 'files', label: '文件', count: fileCount },
		{ id: 'token', label: 'Token', count: result.tokenUsage.samples.length },
		{ id: 'archive', label: '归档' }
	]

	return (
		<motion.div
			initial={shouldReduceMotion ? false : { opacity: 0, y: 10 }}
			animate={{ opacity: 1, y: 0 }}
			transition={{ delay: INIT_DELAY }}
			className='max-sm:px-4'>
			<SessionOverview result={result} tokens={tokens} fileActions={fileActions} />

			<ParseDiagnostics result={result} />

			<nav className='border-border mt-6 flex gap-1 overflow-x-auto border-b' aria-label='Session 审计视图'>
				{tabs.map(item => (
					<button
						key={item.id}
						type='button'
						onClick={() => {
							setTab(item.id)
							setSelection(null)
							if (item.id === 'archive') setArchiveOpened(true)
						}}
						className={`relative shrink-0 px-4 py-3 text-xs font-medium transition ${tab === item.id ? 'text-brand' : 'text-secondary hover:text-primary'}`}>
						{item.label}
						{item.count !== undefined && <span className='ml-1.5 text-[10px] opacity-70'>{item.count.toLocaleString('zh-CN')}</span>}
						{tab === item.id && <span className='bg-brand absolute inset-x-2 bottom-0 h-0.5 rounded-full' />}
					</button>
				))}
			</nav>

			<div className={selection ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(380px,0.62fr)] lg:items-start lg:gap-5' : undefined}>
				<section className='mt-5 min-w-0'>
					{tab === 'activity' && <TrajectoryView result={result} file={file} targetLine={targetLine} />}
					{tab === 'commands' && <CommandsView file={file} original={original} result={result} onSelect={setSelection} />}
					{tab === 'files' && (
						<FilesView
							audit={result.fileAudit}
							files={files}
							cwd={result.meta.cwd}
							selected={selection?.type === 'file-read' || selection?.type === 'file-change' ? selection.value.key : undefined}
							onSelect={setSelection}
						/>
					)}
					{tab === 'token' && (
						<TokenView
							usage={result.tokenUsage}
							metrics={tokens}
							inferredModels={result.inferredModels}
							performance={result.performanceMetrics}
							cost={result.cost}
							onSelect={setSelection}
						/>
					)}
					{archiveOpened && (
						<div className={tab === 'archive' ? undefined : 'hidden'}>
							<ArchiveView result={result} file={file} active={tab === 'archive'} />
						</div>
					)}
				</section>

				{selection && <DetailPanel selection={selection} onClose={() => setSelection(null)} />}
			</div>
		</motion.div>
	)
}
