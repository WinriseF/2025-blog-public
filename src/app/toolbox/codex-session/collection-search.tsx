import { useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { SelectMenu } from '@/components/ui/select-menu'
import type { SessionSummary } from '@/lib/codex-session/types'
import type { SearchMode } from '@winrisef/codex-session/audit'
import type { SearchClient, SearchState } from './search-client'
import { projectLabel } from '@/lib/codex-session/collection'

const modes = [
	{ value: 'messages', label: '对话内容' },
	{ value: 'tools', label: '工具输入、输出与错误' },
	{ value: 'files', label: '文件读取与变更路径' },
	{ value: 'identity', label: 'Session ID、路径与项目' }
] as const

type Props = {
	client: SearchClient
	sessions: SessionSummary[]
	onSelect: (session: SessionSummary, line?: number) => void
}

export function CollectionSearch({ client, sessions, onSelect }: Props) {
	const [limit, setLimit] = useState(50)
	const [query, setQuery] = useState('')
	const [mode, setMode] = useState<SearchMode>('messages')
	const [state, setState] = useState<SearchState>()
	useEffect(() => {
		setState(undefined)
		return () => client.stop()
	}, [sessions, client])

	function start() {
		const keyword = query.trim()
		if (!keyword || !sessions.length) return
		setLimit(50)
		void client.search(sessions, mode, keyword, setState)
	}
	return (
		<section className='mt-4 text-xs' aria-label='跨会话搜索'>
			<form
				className='flex flex-wrap items-center gap-2'
				onSubmit={e => {
					e.preventDefault()
					start()
				}}>
				<SelectMenu<SearchMode>
					ariaLabel='搜索范围'
					className='w-full sm:w-48'
					options={modes}
					value={mode}
					onChange={next => {
						if (next === mode) return
						client.stop()
						setState(undefined)
						setMode(next)
					}}
				/>
				<label className='border-border focus-within:border-brand/60 flex h-11 min-w-40 flex-1 items-center gap-2 rounded-lg border px-3'>
					<Search size={14} className='text-secondary' />
					<input
						type='search'
						aria-label='跨会话搜索'
						className='min-w-0 flex-1 bg-transparent outline-none'
						maxLength={1000}
						placeholder={'搜索 ' + sessions.length + ' 份日志'}
						value={query}
						onChange={e => setQuery(e.target.value)}
					/>
				</label>
				<button disabled={!query.trim() || !sessions.length} className='bg-brand h-11 rounded-lg px-4 text-white disabled:opacity-50'>
					搜索
				</button>
				{state && (
					<button
						type='button'
						className='text-secondary'
						onClick={() => {
							client.stop()
							if (state.running) setState({ ...state, running: false })
							else {
								setQuery('')
								setState(undefined)
							}
						}}>
						{state.running ? '停止搜索' : '清除结果'}
					</button>
				)}
				{state && !state.running && mode !== 'identity' && (
					<button
						type='button'
						className='text-brand'
						title='索引闲置 3 分钟后自动释放'
						onClick={() => {
							client.dispose()
							setState(undefined)
						}}>
						释放索引
					</button>
				)}
			</form>
			{state && (
				<div className='mt-2 max-h-64 overflow-auto'>
					<p role='status' className='text-secondary py-2 break-all'>
						“{state.label}” · 已检查 {state.done} / {state.total} · 命中 {state.hits.length} 份
						{state.failed > 0 && ' · ' + state.failed + ' 份已变化或读取失败，请刷新'}
						{state.skipped > 0 && ' · ' + state.skipped + ' 行跳过或截断' + (mode === 'tools' ? '（单行上限 1 MiB）' : '')}
					</p>
					{state.hits.slice(0, limit).map(({ session, lines, count }) => (
						<div key={session.key} className='border-border flex flex-wrap items-center gap-2 border-t py-2'>
							<button className='hover:text-brand max-w-full truncate text-left' onClick={() => onSelect(session, lines[0])}>
								{projectLabel(session.primary)} · {session.key}
							</button>
							{lines.length > 0 && (
								<span className='text-secondary'>
									{count} 行{count > lines.length && ' · 仅列前 ' + lines.length + ' 行'}
								</span>
							)}
							{lines.map(line => (
								<button key={line} className='text-brand font-mono hover:underline' onClick={() => onSelect(session, line)}>
									L{line}
								</button>
							))}
						</div>
					))}
					{state.hits.length > limit && (
						<button type='button' className='text-brand py-2' onClick={() => setLimit(n => n + 50)}>
							显示更多结果
						</button>
					)}
				</div>
			)}
		</section>
	)
}
