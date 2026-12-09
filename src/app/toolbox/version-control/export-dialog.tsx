'use client'

import { toast } from 'sonner'
import { useEffect, useRef, useState } from 'react'
import { DialogModal } from '@/components/dialog-modal'
import { Archive, LoaderCircle, X } from 'lucide-react'
import { exportRepositoryDiff } from '@/lib/version-control/browser-export'
import { useVersionControlStore } from '@/lib/version-control/store'
import type { ExportFormat, ExportLayout } from '@/lib/version-control/types'

const formats: Array<{ value: ExportFormat; label: string }> = [
	{ value: 'markdown', label: 'Markdown' },
	{ value: 'json', label: 'JSON' },
	{ value: 'xml', label: 'XML' },
	{ value: 'txt', label: 'TXT' }
]
const layouts: Array<{ value: ExportLayout; label: string; desc: string }> = [
	{ value: 'split', label: 'Split', desc: '原始与修改内容分栏结构' },
	{ value: 'unified', label: 'Unified', desc: '统一上下文差异' },
	{ value: 'git-patch', label: 'GitPatch', desc: 'Git 补丁' }
]

export function ExportDialog({ onClose }: { onClose: () => void }) {
	const [format, setFormat] = useState<ExportFormat>('markdown')
	const [layout, setLayout] = useState<ExportLayout>('unified')
	const [running, setRunning] = useState(false)
	const selected = useVersionControlStore(state => state.selectedFileIds.size)
	const job = useRef<AbortController | null>(null)
	useEffect(() => () => job.current?.abort(), [])
	const close = () => {
		job.current?.abort()
		onClose()
	}
	const start = async () => {
		if (job.current) return
		const { repository, diff, files, selectedFileIds, conflictPerspective } = useVersionControlStore.getState()
		if (!repository || !diff) return
		const controller = new AbortController()
		job.current = controller
		setRunning(true)
		try {
			await exportRepositoryDiff(repository, diff.diffId, files.filter(file => selectedFileIds.has(file.fileId)), conflictPerspective, format, layout, controller.signal)
			if (!controller.signal.aborted) onClose()
		} catch (error) {
			if (!controller.signal.aborted && !(error instanceof DOMException && error.name === 'AbortError'))
				toast.error(error instanceof Error ? error.message : String(error))
		} finally {
			job.current = null
			setRunning(false)
		}
	}

	return (
		<DialogModal open onClose={close} ariaLabel='完整导出'
			overlayClassName='z-[130] bg-black/65 backdrop-blur-sm'
			className='border-border bg-article max-h-full w-full max-w-lg overflow-y-auto rounded-xl border p-6 shadow-2xl'>
			<header className='flex items-center'>
				<div className='bg-brand/10 text-brand flex size-9 items-center justify-center rounded-md'>
					<Archive size={17} />
				</div>
				<div className='ml-3'>
					<h3 className='font-semibold'>完整导出</h3>
					<p className='text-secondary text-xs'>{selected} 个文件由浏览器导出</p>
				</div>
				<button type='button' autoFocus aria-label='关闭导出' onClick={close} className='text-secondary hover:text-primary ml-auto'>
					<X size={18} />
				</button>
			</header>
			{running ? (
				<div className='text-secondary flex h-44 flex-col items-center justify-center'>
					<LoaderCircle className='text-brand animate-spin' />
					<p className='mt-4 text-sm'>正在生成导出文件…</p>
					<button onClick={close} className='mt-4 text-xs underline'>
						取消导出
					</button>
				</div>
			) : (
				<>
					<div className='mt-6'>
						<p className='text-secondary mb-2 text-[10px] tracking-wider uppercase'>格式</p>
						<div className='grid grid-cols-2 gap-2 min-[380px]:grid-cols-4'>
							{formats.map(item => (
								<button
									key={item.value}
									aria-pressed={format === item.value}
									onClick={() => setFormat(item.value)}
									className={`rounded-md border px-2 py-2 text-xs ${format === item.value ? 'border-brand bg-brand/10 text-brand' : 'border-border text-secondary'}`}>
									{item.label}
								</button>
							))}
						</div>
					</div>
					<div className='mt-5'>
						<p className='text-secondary mb-2 text-[10px] tracking-wider uppercase'>布局</p>
						<div className='space-y-2'>
							{layouts.map(item => (
								<button
									key={item.value}
									aria-pressed={layout === item.value}
									onClick={() => setLayout(item.value)}
									className={`flex w-full items-center rounded-md border p-3 text-left ${layout === item.value ? 'border-brand bg-brand/7' : 'border-border'}`}>
									<span className='text-xs font-medium'>{item.label}</span>
									<span className='text-secondary ml-auto text-[11px]'>{item.desc}</span>
								</button>
							))}
						</div>
					</div>
					<button onClick={() => void start()} className='bg-brand text-background mt-6 w-full rounded-md py-3 text-sm font-semibold'>
						保存文件
					</button>
				</>
			)}
		</DialogModal>
	)
}
