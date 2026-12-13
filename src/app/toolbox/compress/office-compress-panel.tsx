'use client'

import { useEffect, useRef, useState } from 'react'
import { Ban, Download, FileArchive, Play, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { FileDropzone } from '@/components/ui/file-dropzone'
import { CompressionButton, CompressionField, imagePresets } from './compression-controls'
import type { ImageCompressionPreset } from '@/lib/image-compress/types'
import { compressOffice, type OfficeProgress } from '@/lib/office-compress/pipeline'
import { officeFormat } from '@/lib/office-compress/package'
import { formatBytes } from './image-format'

type Result = { url: string; size: number }
const EMPTY_PROGRESS: OfficeProgress = { stage: '', progress: 0 }

export function OfficeCompressPanel() {
	const [file, setFile] = useState<File | null>(null)
	const [preset, setPreset] = useState<ImageCompressionPreset>('smart')
	const [progress, setProgress] = useState(EMPTY_PROGRESS)
	const [result, setResult] = useState<Result | null>(null)
	const [busy, setBusy] = useState(false)
	const controller = useRef<AbortController | null>(null)
	const resultUrl = useRef<string | undefined>(undefined)
	const mounted = useRef(true)
	const outputName = file?.name.replace(/\.(pptx|docx|xlsx)$/i, '-compressed.$1') ?? ''
	const clearResult = () => {
		if (resultUrl.current) URL.revokeObjectURL(resultUrl.current)
		resultUrl.current = undefined
		setResult(null)
		setProgress(EMPTY_PROGRESS)
	}
	useEffect(() => {
		mounted.current = true
		return () => {
			mounted.current = false
			controller.current?.abort()
			if (resultUrl.current) URL.revokeObjectURL(resultUrl.current)
		}
	}, [])
	const selectFiles = (files: File[]) => {
		if (controller.current || !files.length) return
		if (files.length > 1) {
			toast.error('请一次选择一个 Office 文档')
			return
		}
		try {
			officeFormat(files[0].name)
		} catch (cause) {
			toast.error((cause as Error).message)
			return
		}
		clearResult()
		setFile(files[0])
	}
	const start = async () => {
		if (!file || controller.current) return
		const task = new AbortController()
		controller.current = task
		clearResult()
		setBusy(true)
		try {
			const blob = await compressOffice(file, {
				preset,
				signal: task.signal,
				onProgress: next => {
					if (mounted.current) setProgress(next)
				}
			})
			if (!mounted.current) return
			const url = URL.createObjectURL(blob)
			resultUrl.current = url
			setResult({ url, size: blob.size })
		} catch (cause) {
			if (mounted.current) {
				const canceled = task.signal.aborted || (cause instanceof DOMException && cause.name === 'AbortError')
				if (canceled) toast.info('已取消，未保存压缩结果')
				else toast.error(cause instanceof Error ? cause.message : '文档压缩失败')
			}
		} finally {
			controller.current = null
			if (mounted.current) setBusy(false)
		}
	}
	const savedPercent = file && result ? Math.round((1 - result.size / file.size) * 100) : 0
	const progressPercent = Math.round(progress.progress * 100)
	return (
		<div className='flex flex-col gap-4 sm:gap-5'>
			<FileDropzone
				compact
				icon={FileArchive}
				title='点击或拖拽 Office 文档'
				hint='PPTX · DOCX · XLSX'
				accept='.pptx,.docx,.xlsx'
				disabled={busy}
				onFiles={selectFiles}
			/>
			<CompressionField
				title='图片压缩方案'
				ariaLabel='Office 图片压缩方案'
				value={preset}
				options={imagePresets}
				onChange={setPreset}
				disabled={busy}
				actions={
					<>
						<CompressionButton icon={Play} variant='primary' onClick={start} disabled={!file || busy}>
							开始压缩
						</CompressionButton>
						{busy && (
							<CompressionButton icon={Ban} onClick={() => controller.current?.abort()}>
								取消
							</CompressionButton>
						)}
						{file && !busy && (
							<CompressionButton
								icon={Trash2}
								variant='quiet'
								className='ml-auto'
								onClick={() => {
									clearResult()
									setFile(null)
								}}>
								清空
							</CompressionButton>
						)}
					</>
				}
			/>
			<p className='text-secondary text-xs leading-6'>仅压缩内嵌图片，保留原格式与分辨率，不修改文字、排版、公式和动画。</p>
			{file && (
				<section className='border-border bg-background/25 rounded-2xl border p-5'>
					<div className={result ? 'grid gap-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-start' : 'space-y-4'}>
						<div className='min-w-0 space-y-4'>
							<div className='flex min-w-0 items-center gap-3'>
								<p title={file.name} className='text-primary min-w-0 truncate font-medium'>
									{file.name}
								</p>
								{result && <span className='bg-brand/10 text-brand shrink-0 rounded-full px-3 py-1 text-xs'>节省 {savedPercent}%</span>}
							</div>
							<p className='text-secondary text-xs'>
								{formatBytes(file.size)}
								{result && ` → ${formatBytes(result.size)}`}
							</p>
							{busy && (
								<div aria-live='polite'>
									<div className='text-secondary mb-3 flex justify-between gap-3 text-xs'>
										<span>{progress.stage || '准备压缩'}</span>
										<span className='text-primary font-semibold tabular-nums'>{progressPercent}%</span>
									</div>
									<div
										role='progressbar'
										aria-label='Office 压缩进度'
										aria-valuenow={progressPercent}
										aria-valuemin={0}
										aria-valuemax={100}
										className='bg-border/60 h-2 overflow-hidden rounded-full'>
										<div
											className='bg-brand h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none'
											style={{ width: `${progressPercent}%` }}
										/>
									</div>
								</div>
							)}
						</div>
						{result && (
							<a
								href={result.url}
								download={outputName}
								className='bg-brand inline-flex items-center gap-2 rounded-xl px-4 py-2.5 font-medium text-[#10252e] md:mt-1 md:self-start'>
								<Download size={16} />
								下载压缩文档
							</a>
						)}
					</div>
				</section>
			)}
		</div>
	)
}
