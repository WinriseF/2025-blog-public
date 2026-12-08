'use client'

import { useEffect, useRef, useState } from 'react'
import { Minus, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { deleteSticker, listStickers, saveSticker, type SavedSticker } from '@/lib/face-mask/sticker-library'
import type { ImageSticker } from '@/lib/face-mask/types'

const actionClass = 'grid size-9 place-items-center rounded-lg text-primary hover:bg-brand/10 aria-pressed:bg-brand/15 aria-pressed:text-brand'

function StickerButton({ sticker, active, managing, onClick }: { sticker: SavedSticker; active: boolean; managing: boolean; onClick: () => void }) {
	const thumbnail = useRef<HTMLImageElement>(null)
	useEffect(() => {
		const url = URL.createObjectURL(sticker.file)
		thumbnail.current!.src = url
		return () => URL.revokeObjectURL(url)
	}, [sticker.file])

	const label = managing ? '删除贴纸：' + sticker.file.name : sticker.file.name
	return <button type='button' aria-label={label} title={label} aria-pressed={managing ? undefined : active}
		className='relative size-9 rounded-lg p-1 hover:bg-brand/10 aria-pressed:bg-brand/15' onClick={onClick}>
		<img ref={thumbnail} alt='' draggable={false} className='size-full object-contain' />
		{managing && <span className='absolute top-0 right-0 grid size-4 place-items-center rounded-full bg-rose-600 text-white'><X size={12} /></span>}
	</button>
}

type PickerProps = {
	selectedId?: string
	onChoose: (sticker: ImageSticker) => void
	onDeleted: (id: string) => void
}

export function ImageStickerPicker({ selectedId, onChoose, onDeleted }: PickerProps) {
	const [stickers, setStickers] = useState<SavedSticker[]>([])
	const [managing, setManaging] = useState(false)
	const input = useRef<HTMLInputElement>(null)
	const request = useRef(0)

	useEffect(() => {
		let active = true
		listStickers().then(items => { if (active) setStickers(items) }).catch(() => {
			if (active) toast.error('无法读取本地图片贴纸')
		})
		return () => { active = false; request.current++ }
	}, [])

	async function choose(sticker: SavedSticker, imported = false) {
		const version = ++request.current
		let bitmap: ImageBitmap | undefined
		try {
			bitmap = await createImageBitmap(sticker.file)
			if (imported) await saveSticker(sticker)
		} catch {
			if (version === request.current) {
				toast.error(bitmap ? '贴纸未能保存到本地，请检查浏览器存储空间' : '无法读取贴纸，请选择浏览器支持的图片')
			}
			bitmap?.close()
			return
		}
		if (version !== request.current) {
			bitmap.close()
			return
		}
		onChoose({ id: sticker.id, bitmap })
	}

	async function remove(id: string) {
		try {
			await deleteSticker(id)
			onDeleted(id)
			setStickers(items => items.filter(item => item.id !== id))
			toast.success('已从贴纸库删除')
		} catch {
			toast.error('删除贴纸失败，请重试')
		}
	}

	return <>
		{stickers.map(sticker => <StickerButton key={sticker.id} sticker={sticker} active={selectedId === sticker.id} managing={managing}
			onClick={() => managing ? remove(sticker.id) : choose(sticker)} />)}
		<button type='button' title='添加图片贴纸' aria-label='添加图片贴纸' onClick={() => input.current?.click()}
			className={actionClass}><Plus size={18} aria-hidden /></button>
		{stickers.length > 0 && <button type='button' aria-label='管理贴纸' title='删除图片贴纸' aria-pressed={managing} onClick={() => setManaging(!managing)}
			className={actionClass}><Minus size={18} aria-hidden /></button>}
		<input ref={input} type='file' aria-label='选择贴纸图片' accept='image/*' hidden onChange={event => {
			const file = event.currentTarget.files?.[0]
			event.currentTarget.value = ''
			if (file) void choose({ id: crypto.randomUUID(), file }, true)
		}} />
	</>
}
