import { toast } from 'sonner'
import { ArrowUpRight, FileArchive, Files, FolderOpen, Upload } from 'lucide-react'
import { useRef } from 'react'
import { FileInput } from '@/components/ui/file-dropzone'
import { useFileDrop } from '@/hooks/use-file-drop'
import { cn } from '@/lib/utils'
import type { ZipOutputFileHandle } from '@/lib/zip-packer'

export type ZipPickers = {
	showDirectoryPicker?: (options: { id: string; mode: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>
	showSaveFilePicker?: (options: { suggestedName: string; types?: { description: string; accept: Record<string, string[]> }[] }) => Promise<ZipOutputFileHandle>
}

type ZipInputProps = {
	unpack?: boolean
	disabled?: boolean
	onFiles: (files: File[]) => void
	onDirectory?: () => void
}

export function ZipInput({ unpack, onFiles, onDirectory, disabled }: ZipInputProps) {
	const input = useRef<HTMLInputElement>(null)
	const openFiles = () => input.current?.click()

	function selectFiles(files: File[]) {
		if (unpack && files.length > 1) {
			toast.error('每次打开一个 ZIP 文件。')
			return
		}
		onFiles(files)
	}

	const picker = { onFiles: selectFiles, disabled, multiple: !unpack, accept: unpack ? '.zip,application/zip' : undefined }
	const { dragging, dropProps } = useFileDrop({
		...picker,
		onDirectoryDrop: () => toast.error(onDirectory ? '请用「选择文件夹」打开目录。' : '请拖入文件。')
	})
	const choices = unpack
		? [{ label: '选择 ZIP 文件', hint: '浏览目录，提取所需文件', Icon: FileArchive, open: openFiles }]
		: [
				...(onDirectory ? [{ label: '选择文件夹', hint: '保留目录结构，自由筛选内容', Icon: FolderOpen, open: onDirectory }] : []),
				{ label: '选择文件', hint: '将一个或多个文件打包为 ZIP', Icon: Files, open: openFiles }
			]
	return (
		<section
			{...dropProps}
			data-dragging={dragging || undefined}
			className={cn(
				'rounded-2xl border border-dashed px-5 py-7 transition-colors sm:px-8 sm:py-10',
				dragging ? 'border-brand bg-brand/10' : 'border-brand/35 from-brand/5 to-background/20 bg-linear-to-b'
			)}>
			<div className='mx-auto max-w-2xl'>
				<div className='mb-6 text-center'>
					<h2 className='text-primary text-xl font-semibold'>{unpack ? '打开压缩包' : '选择要打包的内容'}</h2>
					<p className='text-secondary mt-2 inline-flex items-center gap-2 text-sm'>
						<Upload size={15} />
						{unpack ? '将 ZIP 文件拖到这里' : '支持将多个文件拖到这里'}
					</p>
				</div>
				<FileInput ref={input} {...picker} />
				<div className={cn('grid gap-3 sm:gap-4', choices.length > 1 ? 'sm:grid-cols-2' : 'mx-auto max-w-md')}>
					{choices.map(({ label, hint, Icon, open }) => (
						<button
							type='button'
							disabled={disabled}
							key={label}
							aria-label={label}
							onClick={open}
							className='group border-border bg-article/80 hover:border-brand/55 hover:bg-article focus-visible:outline-brand relative flex items-center gap-4 rounded-2xl border p-4 text-left shadow-sm transition focus-visible:outline-2 sm:flex-wrap sm:p-6'>
							<span className='border-brand/15 bg-brand/10 text-brand flex size-11 shrink-0 items-center justify-center rounded-xl border'>
								<Icon size={23} />
							</span>
							<span className='min-w-0 flex-1 sm:basis-full'>
								<span className='text-primary block font-semibold'>{label}</span>
								<span className='text-secondary mt-1 block text-xs leading-5'>{hint}</span>
							</span>
							<ArrowUpRight size={17} className='text-secondary group-hover:text-brand shrink-0 transition sm:absolute sm:top-6 sm:right-6' />
						</button>
					))}
				</div>
			</div>
		</section>
	)
}
