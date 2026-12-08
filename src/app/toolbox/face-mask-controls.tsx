'use client'

import { useEffect, useRef, useState } from 'react'
import { Copy, Download, Droplet, Grid2X2, ImagePlus, ScanFace, Smile, Square, Trash2, type LucideIcon } from 'lucide-react'
import { ImageStickerPicker } from './face-mask-image-stickers'
import { STICKERS } from '@/lib/face-mask/stickers'
import type { MaskMode, MaskStrength, MaskStyle } from '@/lib/face-mask/types'

const tools: { mode: MaskMode; label: string; icon: LucideIcon }[] = [
	{ mode: 'mosaic', label: '马赛克', icon: Grid2X2 }, { mode: 'blur', label: '模糊', icon: Droplet },
	{ mode: 'emoji', label: '表情', icon: Smile }, { mode: 'solid', label: '色块', icon: Square }
]
const colors = { 黑色: '#000000', 白色: '#ffffff', 灰色: '#64748b', 红色: '#e11d48', 黄色: '#fbbf24', 蓝色: '#2563eb' }
const swatchClass = 'm-1 size-7 rounded-full border border-border'
const selectedSwatch = 'outline-2 outline-offset-2 outline-brand'
const optionClass = 'rounded-lg border border-border px-3 py-2 text-sm hover:border-brand aria-pressed:border-brand aria-pressed:bg-brand/10'

function Action({ label, icon: Icon, disabled, onClick }: { label: string; icon: LucideIcon; disabled?: boolean; onClick: () => void }) {
	return <button type='button' aria-label={label} title={label} disabled={disabled} onClick={onClick}
		className='grid size-10 shrink-0 place-items-center rounded-lg text-primary hover:bg-brand/10 hover:text-brand disabled:opacity-35'><Icon size={18} /></button>
}

type Props = {
	style: MaskStyle
	hasSelection: boolean
	onStyle: (patch: Partial<MaskStyle>) => void
	onStickerDeleted: (id: string) => void
	hasMasks: boolean
	detecting: boolean
	onReplace: () => void
	onDetect: () => void
	onClear: () => void
	onCopy: () => void
	onDownload: () => void
}

export function FaceMaskControls({ style, hasSelection, onStyle, onStickerDeleted, hasMasks, detecting, onReplace, onDetect, onClear, onCopy, onDownload }: Props) {
	const [panel, setPanel] = useState<MaskMode | null>(null)
	const toolbar = useRef<HTMLDivElement>(null)
	useEffect(() => {
		if (!panel) return
		const outside = (event: PointerEvent) => {
			if (!toolbar.current?.contains(event.target as Node)) setPanel(null)
		}
		const escape = (event: KeyboardEvent) => {
			if (event.key === 'Escape') setPanel(null)
		}
		document.addEventListener('pointerdown', outside, true)
		document.addEventListener('keydown', escape)
		return () => {
			document.removeEventListener('pointerdown', outside, true)
			document.removeEventListener('keydown', escape)
		}
	}, [panel])

	function togglePanel(mode: MaskMode) {
		if (mode !== style.mode) onStyle({ mode })
		setPanel(current => current === mode ? null : mode)
	}

	function choose(patch: Partial<MaskStyle>) {
		onStyle(patch)
		setPanel(null)
	}

	return <div className='relative z-10 flex flex-wrap items-center justify-between gap-2 max-md:flex-col-reverse max-md:items-stretch'>
		<div ref={toolbar} role='group' aria-label={hasSelection ? '区域样式' : '画笔样式'} className='relative flex gap-1'>
			{tools.map(({ mode, label, icon: Icon }) =>
				<button type='button' key={mode} aria-label={label} aria-pressed={style.mode === mode} aria-expanded={panel === mode}
					title={(hasSelection ? '所选区域：' : '画笔：') + label}
					onClick={() => togglePanel(mode)}
					className='group flex h-10 shrink-0 items-center justify-center rounded-lg border border-transparent px-[11px] text-sm text-secondary transition-colors duration-200 hover:bg-brand/5 aria-pressed:border-brand/40 aria-pressed:bg-brand/10 aria-pressed:text-brand motion-reduce:transition-none'>
					<Icon size={16} aria-hidden />
					<span aria-hidden className='max-w-0 overflow-hidden whitespace-nowrap opacity-0 transition-[max-width,opacity] duration-200 ease-out group-aria-pressed:max-w-[4em] group-aria-pressed:opacity-100 motion-reduce:transition-none'>
						<span className='pl-1.5'>{label}</span>
					</span>
				</button>)}
			{panel && <div role='group' aria-label={tools.find(tool => tool.mode === panel)!.label + '设置'}
				className='absolute top-full left-0 z-20 mt-1 flex max-h-[40dvh] w-max max-w-full flex-wrap gap-1.5 overflow-auto rounded-xl border border-border bg-card p-2 text-primary shadow-lg md:max-w-sm'>
				{(panel === 'mosaic' || panel === 'blur') && (panel === 'mosaic' ? ['细', '中', '粗'] : ['弱', '中', '强']).map((label, index) => {
					const key = panel === 'mosaic' ? 'mosaicSize' : 'blurStrength'
					const value = (index + 1) as MaskStrength
					return <button type='button' key={label} className={optionClass} aria-pressed={style[key] === value} onClick={() => choose({ [key]: value })}>{label}</button>
				})}
				{panel === 'emoji' && <>
					{STICKERS.map(({ emoji, label }) => <button type='button' key={label} title={label} aria-label={label} aria-pressed={!style.imageSticker && style.emoji === emoji}
						className='size-9 rounded-lg text-xl hover:bg-brand/10 aria-pressed:bg-brand/15' onClick={() => choose({ emoji, imageSticker: undefined })}>{emoji}</button>)}
					<ImageStickerPicker onDeleted={onStickerDeleted} selectedId={style.imageSticker?.id} onChoose={imageSticker => choose({ imageSticker })} />
				</>}
				{panel === 'solid' && <>
					{Object.entries(colors).map(([name, color]) => {
						const active = !style.customColor && style.color === color
						return <button type='button' key={color} title={name} aria-label={name} aria-pressed={active}
							style={{ backgroundColor: color }} className={`${swatchClass} ${active ? selectedSwatch : ''}`}
							onClick={() => choose({ color, customColor: false })} />
					})}
					<label title='自定义颜色' className={`${swatchClass} relative grid place-items-center focus-within:ring-2 focus-within:ring-brand/40 ${style.customColor ? selectedSwatch : ''}`}
						style={{ background: 'conic-gradient(#ef646e 0 60deg, #f9b950 60deg 120deg, #83c56a 120deg 180deg, #4ebeb2 180deg 240deg, #609be4 240deg 300deg, #ae82d5 300deg)' }}>
						{style.customColor && <span aria-hidden className='size-3 rounded-full border border-white' style={{ backgroundColor: style.color }} />}
						<input type='color' aria-label='自定义颜色' value={style.color}
							aria-description={style.customColor ? '当前已选中自定义颜色' : undefined}
							onClick={() => { if (!style.customColor) onStyle({ customColor: true }) }}
							onChange={event => onStyle({ color: event.target.value, customColor: true })}
							className='absolute inset-0 h-full w-full cursor-pointer opacity-0' />
					</label>
				</>}
			</div>}
		</div>
		<div role='group' aria-label='图片操作' className='ml-auto flex items-center gap-0.5'>
			<Action label='更换图片' icon={ImagePlus} onClick={onReplace} />
			<Action label={detecting ? '正在检测人脸' : '检测人脸'} icon={ScanFace} onClick={onDetect} disabled={detecting} />
			<span className='mx-1 h-5 border-l border-border' />
			<Action label='清空遮挡' icon={Trash2} onClick={onClear} disabled={!hasMasks} />
			<Action label='复制图片' icon={Copy} onClick={onCopy} />
			<Action label='下载图片' icon={Download} onClick={onDownload} />
		</div>
	</div>
}
