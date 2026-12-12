import { useLayoutEffect, useRef, useState, type ClipboardEvent, type ReactNode } from 'react'
import { Download, ImagePlus, X } from 'lucide-react'
import { toast } from 'sonner'
import { ImagePreviewDialog } from '@/components/image-preview-dialog'
import { downloadBlob, downloadUrl } from '@/lib/download-blob'
import { messageError, messageLimitLabel, messageSize, type MessageDraft } from '@/lib/transfer-message'
import { TRANSFER_LIMITS } from '@/lib/transfer-types'

type ComposerProps = {
	draft: MessageDraft
	setDraft: (draft: MessageDraft) => void
	bytes: number
	busy: boolean
	children: ReactNode
}

function usage(bytes: number) {
	if (bytes < 1024) return bytes + ' B'
	if (bytes < 1024 ** 2) return Math.ceil(bytes / 1024) + ' KB'
	return (bytes / 1024 ** 2).toFixed(2) + ' MB'
}

export function MessageComposer({ draft, setDraft, bytes, busy, children }: ComposerProps) {
	const input = useRef<HTMLInputElement>(null)
	const editor = useRef<HTMLTextAreaElement>(null)
	const { images, text } = draft
	const full = images.length >= TRANSFER_LIMITS.maxImages
	const over = bytes > TRANSFER_LIMITS.maxMessageBytes

	function append(files: File[], nextText = text) {
		if (busy || !files.length) return
		const next = { text: nextText, images: [...images, ...files] }
		const error = messageError(next.images, messageSize(next))
		if (error) return toast.error(error, { id: 'relay-images' })
		toast.dismiss('relay-images')
		setDraft(next)
	}

	function paste(event: ClipboardEvent<HTMLDivElement>) {
		const data = event.clipboardData
		const files = data.files.length ? Array.from(data.files) : Array.from(data.items).flatMap(item => item.getAsFile() ?? [])
		if (!files.length || !editor.current) return
		event.preventDefault()
		const { selectionStart, selectionEnd } = editor.current
		const pasted = data.getData('text/plain')
		append(files, pasted ? text.slice(0, selectionStart) + pasted + text.slice(selectionEnd) : text)
	}

	return (
		<div className='space-y-3' onPaste={paste}>
			<div className='flex items-center justify-between gap-2'>
				<label htmlFor='relay-content' className='text-sm font-medium'>
					图文内容
				</label>
				<span id='relay-usage' className={'text-xs tabular-nums ' + (over ? 'text-red-500' : 'text-secondary')}>
					{over ? '已超出 ' + usage(bytes - TRANSFER_LIMITS.maxMessageBytes) : usage(bytes) + ' / ' + messageLimitLabel}
				</span>
			</div>
			<div
				onDragOver={event => {
					if (!event.dataTransfer.types.includes('Files')) return
					event.preventDefault()
					event.dataTransfer.dropEffect = busy ? 'none' : 'copy'
				}}
				onDrop={event => {
					if (!event.dataTransfer.files.length) return
					event.preventDefault()
					append(Array.from(event.dataTransfer.files))
				}}
				className='border-brand/20 bg-bg/30 focus-within:border-brand focus-within:ring-brand/10 rounded-2xl border focus-within:ring-2'>
				<textarea
					id='relay-content'
					autoFocus
					aria-describedby='relay-usage'
					aria-invalid={over}
					rows={images.length ? 4 : 6}
					value={text}
					ref={editor}
					onChange={event => setDraft({ images, text: event.target.value })}
					placeholder='输入文字，或粘贴、拖入图片'
					className='block w-full resize-y rounded-2xl bg-transparent p-4 text-sm leading-6 focus-visible:outline-none'
				/>
				{images.length > 0 && <ImageStrip images={images} remove={i => setDraft({ text, images: images.filter((_, index) => i !== index) })} />}
			</div>
			<div className='flex flex-wrap items-center justify-between gap-2'>
				<input
					ref={input}
					type='file'
					accept='image/*'
					multiple
					hidden
					aria-label='选择要发送的图片'
					onChange={({ currentTarget }) => {
						append(Array.from(currentTarget.files ?? []))
						currentTarget.value = ''
					}}
				/>
				<button
					type='button'
					disabled={full}
					onClick={() => input.current?.click()}
					className='text-brand inline-flex min-h-10 items-center gap-2 rounded-lg text-sm font-medium hover:underline disabled:opacity-50'>
					<ImagePlus size={18} />
					添加图片
					<span className='text-secondary text-xs tabular-nums'>
						{images.length}/{TRANSFER_LIMITS.maxImages}
					</span>
				</button>
				{children}
			</div>
		</div>
	)
}

async function downloadAll(images: File[]) {
	const { scanZipFiles, initialZipSelection, writeZipArchive } = await import('@/lib/zip-packer')
	// Screenshots frequently share the same filename.
	const scan = scanZipFiles(images.map((image, i) => new File([image], `${i + 1}-${image.name}`)))
	const { blob, skippedEntries } = await writeZipArchive({
		scan,
		selectedIds: initialZipSelection(scan.nodes),
		compression: { level: 0, skipAlreadyCompressed: true },
		includeRoot: false,
		signal: new AbortController().signal,
		onProgress: () => {}
	})
	if (!blob || skippedEntries.length) throw new Error('无法打包全部图片')
	downloadBlob(blob, 'images.zip')
}

function useImagePreviews(images: File[]) {
	const cache = useRef(new Map<File, string>())
	const [urls, setUrls] = useState<string[]>([])
	const [unavailable, setUnavailable] = useState<File[]>([])
	useLayoutEffect(() => {
		const entries = cache.current
		return () => {
			entries.forEach(url => URL.revokeObjectURL(url))
			entries.clear()
		}
	}, [])

	useLayoutEffect(() => {
		const entries = cache.current
		for (const [file, url] of entries) {
			if (images.includes(file)) continue
			URL.revokeObjectURL(url)
			entries.delete(file)
		}
		for (const file of images) if (!entries.has(file)) entries.set(file, URL.createObjectURL(file))
		setUrls(images.map(file => entries.get(file)!))
		setUnavailable(current => current.filter(image => images.includes(image)))
	}, [images])

	function markUnavailable(image: File) {
		setUnavailable(current => [...current, image])
	}
	return { urls, unavailable, markUnavailable }
}

export function ImageStrip({ images, remove }: { images: File[]; remove?: (index: number) => void }) {
	const { urls, unavailable, markUnavailable } = useImagePreviews(images)
	const [preview, setPreview] = useState<number | null>(null)
	const [packing, setPacking] = useState(false)
	const single = !remove && images.length === 1
	const size = remove ? 'size-20' : single ? 'w-full' : 'size-32'

	async function saveArchive() {
		setPacking(true)
		try {
			await downloadAll(images)
		} catch {
			toast.error('打包失败，请逐张下载图片')
		} finally {
			setPacking(false)
		}
	}

	return (
		<div className={remove ? 'px-3 pb-3' : 'space-y-3'}>
			{!remove && images.length > 1 && (
				<div className='flex items-center justify-between text-sm'>
					<span className='text-secondary'>{images.length} 张图片</span>
					<button
						type='button'
						disabled={packing}
						className='text-brand inline-flex min-h-10 items-center gap-2 font-medium hover:underline'
						onClick={saveArchive}>
						<Download size={16} />
						{packing ? '打包中…' : '下载全部图片'}
					</button>
				</div>
			)}
			<div className='flex gap-2 overflow-x-auto overscroll-x-contain sm:flex-wrap'>
				{images.map((image, i) => (
					<div key={urls[i] ?? i} className={'bg-bg/50 border-border relative shrink-0 overflow-hidden rounded-xl border ' + size}>
						<button
							type='button'
							aria-label={`预览第 ${i + 1} 张图片`}
							onClick={() => setPreview(i)}
							className='block size-full cursor-zoom-in focus-visible:-outline-offset-2'>
							{unavailable.includes(image) ? (
								<span className='text-secondary block truncate px-2 py-8 text-xs'>{image.name}</span>
							) : (
								urls[i] && (
									<img
										src={urls[i]}
										alt={image.name}
										onError={() => markUnavailable(image)}
										className={single ? 'max-h-80 w-full object-contain' : 'size-full object-cover'}
									/>
								)
							)}
						</button>
						<button
							type='button'
							aria-label={`${remove ? '移除' : '下载'}第 ${i + 1} 张图片`}
							title={remove ? '移除图片' : image.name}
							className='absolute top-0 right-0 grid size-9 place-items-center rounded-xl text-white focus-visible:-outline-offset-2'
							onClick={() => (remove ? remove(i) : downloadUrl(image.name, urls[i]))}>
							<span className='grid size-6 place-items-center rounded-full bg-black/65'>{remove ? <X size={15} /> : <Download size={15} />}</span>
						</button>
					</div>
				))}
			</div>
			{preview !== null && (
				<ImagePreviewDialog
					src={urls[preview]}
					message={unavailable.includes(images[preview]) ? '浏览器无法预览这张图片，原图仍会保留' : undefined}
					alt={images[preview].name}
					onClose={() => setPreview(null)}
					gallery={images.length > 1 ? { index: preview, length: images.length, swipe: true, onChange: setPreview } : undefined}
				/>
			)}
		</div>
	)
}
