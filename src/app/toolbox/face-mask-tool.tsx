'use client'

import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { ImageIcon } from 'lucide-react'
import { toast } from 'sonner'
import { FileDropzone, FileInput } from '@/components/ui/file-dropzone'
import { FaceMaskControls } from './face-mask-controls'
import { FaceMaskEditor } from './face-mask-editor'
import { detectFaceRects } from '@/lib/face-mask/detector'
import { copyMaskedImage, downloadMaskedImage } from '@/lib/face-mask/export-image'
import { fontSize, isAnnotation, textBounds } from '@/lib/face-mask/annotations'
import { withMask } from '@/lib/face-mask/interactions'
import { DEFAULT_STICKER } from '@/lib/face-mask/stickers'
import type { EditorTool, LoadedImage, MaskItem, MaskStyle, Rect } from '@/lib/face-mask/types'

const initialBrush: MaskStyle = { mode: 'mosaic', mosaicSize: 2, blurStrength: 2, emoji: DEFAULT_STICKER.emoji, color: '#000000' }
const imageTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp']
const firstImage = (files: File[]) => files.find(file => file.type.startsWith('image/'))

type Document = { masks: MaskItem[]; crop: Rect | null }
type History = { past: Document[]; present: Document; future: Document[] }
type Edit = 'undo' | 'redo' | ((current: Document) => Document)
const emptyHistory: History = { past: [], present: { masks: [], crop: null }, future: [] }
function applyEdit(state: History, edit: Edit): History {
	const { past, present, future } = state
	if (edit === 'undo') return past.length ? { past: past.slice(0, -1), present: past[past.length - 1], future: [present, ...future] } : state
	if (edit === 'redo') return future.length ? { past: [...past, present], present: future[0], future: future.slice(1) } : state
	const next = edit(present)
	return next === present ? state : { past: [...past.slice(-49), present], present: next, future: [] }
}

function editableTarget(target: EventTarget | null) {
	return target instanceof HTMLElement && (target.isContentEditable || !!target.closest('textarea, input'))
}

function ImageWorkspace({ image, onReplace, hasEdits }: { image: LoadedImage; onReplace: () => void; hasEdits: { current: boolean } }) {
	const [{ present: { masks, crop }, past, future }, edit] = useReducer(applyEdit, emptyHistory)
	const [brush, setBrush] = useState(initialBrush)
	const [cropping, setCropping] = useState(false)
	const [selectedId, select] = useState<string | null>(null)
	const [detecting, setDetecting] = useState(false)
	const mounted = useRef(false)
	const selected = masks.find(mask => mask.id === selectedId)
	useEffect(() => {
		mounted.current = true
		return () => { mounted.current = false }
	}, [])
	useEffect(() => { hasEdits.current = masks.length > 0 || !!crop }, [masks, crop, hasEdits])

	const removeSelected = useCallback(() => {
		if (!selectedId) return
		edit(doc => ({ ...doc, masks: doc.masks.filter(item => item.id !== selectedId) }))
		select(null)
	}, [selectedId])

	function commitMask(mask: MaskItem) {
		edit(doc => ({ ...doc, masks: withMask(doc.masks, mask) }))
	}

	const navigateHistory = useCallback((direction: 'undo' | 'redo') => {
		edit(direction)
		select(null)
	}, [])

	useEffect(() => {
		function key(event: KeyboardEvent) {
			if (editableTarget(event.target) || event.defaultPrevented) return
			const shortcut = event.key.toLowerCase()
			if ((event.metaKey || event.ctrlKey) && (shortcut === 'z' || shortcut === 'y')) {
				event.preventDefault()
				navigateHistory(shortcut === 'y' || event.shiftKey ? 'redo' : 'undo')
			} else if (event.key === 'Escape') { select(null); setCropping(false) }
			else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
				event.preventDefault()
				removeSelected()
			}
		}
		window.addEventListener('keydown', key)
		return () => window.removeEventListener('keydown', key)
	}, [selectedId, removeSelected, navigateHistory])

	async function detect() {
		if (detecting) return
		setDetecting(true)
		let cropped: ImageBitmap | undefined
		try {
			if (crop) cropped = await createImageBitmap(image.bitmap, crop.x, crop.y, crop.width, crop.height)
			const source = cropped ?? image.bitmap
			const rects = await detectFaceRects(source, source.width, source.height)
			if (!mounted.current) return
			if (!rects.length) { toast.info('没有检测到人脸'); return }
			const faces: MaskItem[] = rects.map(rect => ({ ...rect, x: rect.x + (crop?.x ?? 0), y: rect.y + (crop?.y ?? 0), ...brush, mode: isAnnotation(brush.mode) ? 'mosaic' : brush.mode, id: crypto.randomUUID(), source: 'auto' }))
			edit(doc => ({ ...doc, masks: [...doc.masks.filter(mask => mask.source !== 'auto'), ...faces] }))
			select(null)
			toast.success('已遮挡 ' + faces.length + ' 张人脸')
		} catch {
			if (mounted.current) toast.error('人脸检测失败，可以继续拖动框选')
		} finally {
			cropped?.close()
			if (mounted.current) setDetecting(false)
		}
	}

	async function output(copy: boolean) {
		try {
			if (copy) await copyMaskedImage(image, masks, crop)
			else await downloadMaskedImage(image, masks, crop)
			toast.success(copy ? '图片已复制' : '图片已下载')
		} catch {
			toast.error(copy ? '复制失败，请允许写入剪贴板或下载图片' : '图片下载失败，请重试')
		}
	}

	function activate(tool: EditorTool) {
		setCropping(tool === 'crop')
		if (selected && tool !== 'crop' && !isAnnotation(selected.mode) && !isAnnotation(tool) && selected.mode !== tool) {
			commitMask({ ...selected, mode: tool })
		} else if (tool === 'crop' || selected?.mode !== tool) select(null)
		if (tool !== 'crop') setBrush(current => ({ ...current, mode: tool }))
	}

	function changeStyle(patch: Partial<MaskStyle>) {
		setBrush(current => ({ ...current, ...patch }))
		if (!selected) return
		let next = { ...selected, ...patch }
		if (patch.textSize && next.mode === 'text') {
			const ctx = document.createElement('canvas').getContext('2d')!
			next = { ...next, ...textBounds(next, next.text ?? '', ctx) }
		} else if (patch.textSize && next.mode === 'number') {
			const size = Math.ceil(fontSize(next) * 1.5)
			next = { ...next, width: size, height: size }
		}
		commitMask(next)
	}

	const tool = cropping ? 'crop' : selected?.mode ?? brush.mode
	return <div className='flex h-[max(320px,calc(100dvh-19rem))] flex-col gap-2 max-md:h-[max(280px,calc(100dvh-13rem))]'>
		<FaceMaskControls tool={tool} style={selected ?? brush} onTool={activate} hasSelection={!!selected}
			hasMasks={!!masks.length} detecting={detecting} onStyle={changeStyle}
			canUndo={!!past.length} canRedo={!!future.length} onHistory={navigateHistory}
			onStickerDeleted={id => setBrush(current => current.imageSticker?.id === id ? { ...current, imageSticker: undefined } : current)}
			onReplace={onReplace} onDetect={detect}
			onClear={() => { edit(doc => ({ ...doc, masks: [] })); select(null) }}
			onCopy={() => void output(true)} onDownload={() => void output(false)} />
		<FaceMaskEditor image={image} masks={masks} crop={crop} cropping={cropping} brush={brush} selected={selected} onSelect={select}
			onCrop={rect => { edit(doc => ({ ...doc, crop: rect })); setCropping(false); select(null) }}
			onCommit={commitMask}
			onDelete={removeSelected} />
	</div>
}

export function FaceMaskTool() {
	const [image, setImage] = useState<LoadedImage | null>(null)
	const fileInput = useRef<HTMLInputElement>(null)
	const hasEdits = useRef(false)
	const version = useRef(0)
	useEffect(() => () => { version.current++ }, [])
	useEffect(() => () => image?.bitmap.close(), [image])

	const openImage = useCallback(async (file?: File) => {
		if (!file) return
		if (!imageTypes.includes(file.type)) { toast.error('支持 PNG、JPG 和 WEBP 图片'); return }
		const request = ++version.current
		try {
			const bitmap = await createImageBitmap(file)
			if (request !== version.current || (hasEdits.current && !window.confirm('更换图片并丢弃当前编辑？'))) {
				bitmap.close()
				return
			}
			hasEdits.current = false
			setImage({ file, name: file.name || 'image', type: file.type, bitmap, width: bitmap.width, height: bitmap.height, id: request })
		} catch {
			if (request === version.current) toast.error('图片读取失败，请换一张图片试试')
		}
	}, [])

	useEffect(() => {
		function paste(event: ClipboardEvent) {
			if (event.defaultPrevented || editableTarget(event.target)) return
			const file = firstImage(Array.from(event.clipboardData?.files ?? []))
			if (!file) return
			event.preventDefault()
			void openImage(file)
		}
		window.addEventListener('paste', paste)
		return () => window.removeEventListener('paste', paste)
	}, [openImage])

	const picker = { accept: imageTypes.join(','), onFiles: (files: File[]) => openImage(firstImage(files)) }
	return <div className='mx-auto max-w-6xl'>
		<header className='mb-3 flex flex-wrap items-baseline justify-between gap-x-3'>
			<h1 className='text-xl font-semibold text-primary'>图片标注</h1>
			{image && <p className='text-xs text-secondary'>
				<span className='pointer-coarse:hidden'>点击选中 · 滚轮缩放 · 右键拖动平移</span>
				<span className='hidden pointer-coarse:inline'>单指编辑 · 双指缩放或平移</span>
			</p>}
		</header>
		{image ? (
			<>
				<FileInput ref={fileInput} {...picker} />
				<ImageWorkspace key={image.id} image={image} onReplace={() => fileInput.current?.click()} hasEdits={hasEdits} />
			</>
		) : (
			<FileDropzone {...picker} icon={ImageIcon} title='点击、拖拽或粘贴图片' hint='Ctrl+V / ⌘V 粘贴截图或图片，支持 PNG / JPG / WEBP' />
		)}
	</div>
}
