'use client'

import { useCallback, useEffect, useState } from 'react'
import { Ban, Download, Image as ImageIcon, Play, ShieldCheck, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { FileDropzone } from '@/components/ui/file-dropzone'
import { downloadImageArchive } from '@/lib/image-compress/image-archive'
import { DEFAULT_IMAGE_COMPRESSION_OPTIONS } from '@/lib/image-compress/presets'
import type { ImageCompressionOptions } from '@/lib/image-compress/types'
import { ImageCompareDialog } from './image-compare-dialog'
import { CompressionButton } from './compression-controls'
import { imageAccept, imageHint, ImageOptions } from './image-options'
import { ImageResultList } from './image-result-list'
import { useImageCompress } from './use-image-compress'

export function ImageCompressPanel({ active }: { active: boolean }) {
	const controller = useImageCompress()
	const [options, setOptions] = useState<ImageCompressionOptions>(DEFAULT_IMAGE_COMPRESSION_OPTIONS)
	const [compareId, setCompareId] = useState<string | null>(null)
	const compareItem = compareId ? controller.items.find(item => item.id === compareId) : undefined

	const ingest = useCallback(
		async (files: File[]) => {
			const result = await controller.addFiles(files)
			if (result.accepted) toast.success(`已加入 ${result.accepted} 张图片`)
			if (result.rejected.length)
				toast.error(result.rejected.length === 1 ? result.rejected[0] : `${result.rejected[0]}；另有 ${result.rejected.length - 1} 个文件未加入`)
		},
		[controller.addFiles]
	)

	useEffect(() => {
		if (!active) return
		const handlePaste = (event: ClipboardEvent) => {
			const target = event.target as HTMLElement | null
			if (target?.matches('input, textarea, [contenteditable="true"]')) return
			const files = Array.from(event.clipboardData?.files ?? [])
			if (files.length) void ingest(files)
		}
		window.addEventListener('paste', handlePaste)
		return () => window.removeEventListener('paste', handlePaste)
	}, [active, ingest])

	const handleDownloadAll = async () => {
		try {
			await downloadImageArchive(
				controller.results.map(({ item, result }) => ({
					sourceName: item.file.name,
					outputName: item.outputName,
					format: result.format,
					blob: result.blob,
					lastModified: item.file.lastModified
				}))
			)
		} catch (error) {
			toast.error(error instanceof Error ? error.message : '批量下载失败')
		}
	}

	return (
		<div className='flex flex-col gap-4 sm:gap-5'>
			<FileDropzone compact icon={ImageIcon} title='点击、拖拽或粘贴图片' hint={imageHint} multiple accept={imageAccept} onFiles={ingest} />

			<ImageOptions value={options} disabled={controller.isActive} onChange={setOptions} />

			<div className='border-border flex flex-wrap items-center gap-2 border-t pt-4 max-sm:[&>button]:px-2.5 max-sm:[&>button]:text-xs'>
				<CompressionButton
					icon={Play}
					variant='primary'
					disabled={!controller.items.length || controller.isActive}
					onClick={() =>
						controller.start(
							controller.items.map(item => item.id),
							options
						)
					}>
					全部压缩
				</CompressionButton>
				{controller.isActive && (
					<CompressionButton icon={Ban} onClick={controller.cancelAll}>
						取消全部
					</CompressionButton>
				)}
				<CompressionButton
					icon={Download}
					disabled={!controller.results.length}
					onClick={handleDownloadAll}
					className={controller.isActive ? 'max-sm:order-last' : undefined}>
					下载结果{controller.results.length > 1 && <span className='max-[380px]:hidden'>ZIP</span>}
				</CompressionButton>
				<CompressionButton
					icon={Trash2}
					variant='quiet'
					disabled={!controller.items.length}
					onClick={controller.clear}
					className='ml-auto max-sm:size-11 max-sm:justify-center'
					aria-label='清空'
					title='清空'>
					<span className='hidden sm:inline'>清空</span>
				</CompressionButton>
			</div>

			<ImageResultList
				items={controller.items}
				onStart={id => controller.start([id], options)}
				onCancel={controller.cancel}
				onRemove={controller.remove}
				onCompare={setCompareId}
				onRename={controller.rename}
			/>

			<div className='text-secondary flex items-start gap-3 text-xs leading-5'>
				<ShieldCheck size={17} className='text-brand mt-0.5 shrink-0' />
				<p>图片在本机处理，首次使用时按需加载压缩组件。</p>
			</div>

			{compareItem?.result && <ImageCompareDialog item={compareItem} onClose={() => setCompareId(null)} />}
		</div>
	)
}
