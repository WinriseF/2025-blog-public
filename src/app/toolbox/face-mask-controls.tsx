'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUpRight, Circle, CircleDot, Crop, Ellipsis, Highlighter, Minus, PenLine, RectangleHorizontal, Redo2, Type, Undo2, Copy, Download, Droplet, Grid2X2, ImagePlus, ScanFace, Smile, Square, Trash2, type LucideIcon } from 'lucide-react'
import { ImageStickerPicker } from './face-mask-image-stickers'
import { STICKERS } from '@/lib/face-mask/stickers'
import { defaultInk, isAnnotation } from '@/lib/face-mask/annotations'
import type { EditorTool, MaskMode, MaskStrength, MaskStyle } from '@/lib/face-mask/types'

const strengthLabels = {
	mosaicSize: ['细', '中', '粗'],
	blurStrength: ['弱', '中', '强'],
	weight: ['细', '中', '粗'],
	textSize: ['小', '中', '大']
}
const tools = {
	mosaic: { label: '马赛克', icon: Grid2X2, strength: 'mosaicSize' },
	blur: { label: '模糊', icon: Droplet, strength: 'blurStrength' },
	solid: { label: '色块', icon: Square, strength: null },
	rectangle: { label: '矩形', icon: RectangleHorizontal, strength: 'weight' },
	ellipse: { label: '椭圆', icon: Circle, strength: 'weight' },
	arrow: { label: '箭头', icon: ArrowUpRight, strength: 'weight' },
	line: { label: '直线', icon: Minus, strength: 'weight' },
	highlight: { label: '荧光笔', icon: Highlighter, strength: 'weight' },
	pen: { label: '画笔', icon: PenLine, strength: 'weight' },
	text: { label: '文字', icon: Type, strength: 'textSize' },
	number: { label: '序号', icon: CircleDot, strength: 'textSize' },
	emoji: { label: '表情', icon: Smile, strength: null }
} satisfies Record<MaskMode, { label: string; icon: LucideIcon; strength: keyof typeof strengthLabels | null }>
const modes = Object.keys(tools) as MaskMode[]
type Group = '遮挡' | '标注' | '贴纸'
function groupFor(mode: MaskMode): Group { return mode === 'emoji' ? '贴纸' : isAnnotation(mode) ? '标注' : '遮挡' }
const groupIcons = { 遮挡: Grid2X2, 标注: Highlighter, 贴纸: Smile }
const colors = { 黑色: '#000000', 白色: '#ffffff', 灰色: '#64748b', 红色: '#e11d48', 黄色: '#fbbf24', 蓝色: '#2563eb' }
const swatchClass = 'm-1 size-7 rounded-full border border-border'
const selectedSwatch = 'outline-2 outline-offset-2 outline-brand'
const optionClass = 'rounded-lg border border-border px-3 py-2 text-sm hover:border-brand aria-pressed:border-brand aria-pressed:bg-brand/10'

function Action({ label, icon: Icon, disabled, onClick }: { label: string; icon: LucideIcon; disabled?: boolean; onClick: () => void }) {
	return <button type='button' aria-label={label} title={label} disabled={disabled} onClick={onClick}
		className='grid size-10 shrink-0 place-items-center rounded-lg text-primary hover:bg-brand/10 hover:text-brand disabled:opacity-35'><Icon size={18} /></button>
}

type Props = {
	tool: EditorTool
	onTool: (tool: EditorTool) => void
	canUndo: boolean
	canRedo: boolean
	onHistory: (direction: 'undo' | 'redo') => void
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

export function FaceMaskControls({ tool, onTool, style, hasSelection, onStyle, onStickerDeleted, hasMasks, detecting, onReplace, onDetect, onClear, onCopy, onDownload, canUndo, canRedo, onHistory }: Props) {
	const [panel, setPanel] = useState<MaskMode | 'more' | Group | null>(null)
	const [layout, setLayout] = useState<'wide' | 'compact' | 'phone'>('wide')
	const compact = layout !== 'wide'
	const toolbar = useRef<HTMLDivElement>(null)
	useLayoutEffect(() => {
		const el = toolbar.current!
		const measure = () => setLayout(el.clientWidth < 460 ? 'phone' : el.clientWidth < 900 ? 'compact' : 'wide')
		measure()
		const observer = new ResizeObserver(measure)
		observer.observe(el)
		return () => observer.disconnect()
	}, [])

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

	function togglePanel(mode: MaskMode, grouped: boolean) {
		onTool(mode)
		setPanel(current => current === mode || (grouped && !isAnnotation(mode)) ? null : mode)
	}

	function choose(patch: Partial<MaskStyle>) {
		onStyle(patch)
		setPanel(null)
	}

	const group = panel === '遮挡' || panel === '贴纸' || panel === '标注' ? panel : null
	const current = tool === 'crop' ? null : tools[tool]
	const options = tool !== 'crop' && (panel === tool || group === groupFor(tool)) ? tool : null
	const annotation = options !== null && isAnnotation(options)
	const strength = options && tools[options].strength
	const color = annotation ? style.ink ?? defaultInk : style.color
	const customColor = annotation ? !Object.values(colors).includes(color) : style.customColor
	const setColor = (value: string, custom: boolean) => onStyle(annotation ? { ink: value } : { color: value, customColor: custom })
	function action(run: () => void) {
		setPanel(null)
		run()
	}
	const redo = <Action label='重做' icon={Redo2} disabled={!canRedo} onClick={() => action(() => onHistory('redo'))} />
	const actions = <>
		<Action label='裁剪' icon={Crop} onClick={() => { onTool('crop'); setPanel(null) }} />
		<Action label='更换图片' icon={ImagePlus} onClick={() => action(onReplace)} />
		<Action label={detecting ? '正在检测人脸' : '检测人脸'} icon={ScanFace} onClick={() => action(onDetect)} disabled={detecting} />
		<Action label='清空标记' icon={Trash2} onClick={() => action(onClear)} disabled={!hasMasks} />
	</>
	const toolButton = (mode: MaskMode, grouped: boolean) => {
		const { label, icon: Icon } = tools[mode]
		return <button type='button' key={mode} aria-label={label} title={label} aria-pressed={tool === mode}
			aria-expanded={options === mode} className={'group flex h-10 shrink-0 items-center justify-center rounded-lg px-2.5 text-sm text-secondary hover:bg-brand/5 aria-pressed:bg-brand/10 aria-pressed:text-brand ' + (grouped ? 'gap-1' : '')}
			onClick={() => togglePanel(mode, grouped)}>
			<Icon size={17} aria-hidden />
			<span aria-hidden className={grouped ? '' : 'max-w-0 overflow-hidden whitespace-nowrap opacity-0 transition-[max-width,opacity] duration-200 group-aria-pressed:max-w-[4em] group-aria-pressed:opacity-100 motion-reduce:transition-none'}>
				<span className={grouped ? '' : 'pl-1.5'}>{label}</span>
			</span>
		</button>
	}
	return <div ref={toolbar} onPointerDownCapture={() => {
		// Some touch browsers leave the text field focused when a toolbar button is tapped.
		if (document.activeElement instanceof HTMLTextAreaElement) document.activeElement.blur()
	}} className='relative z-10 flex flex-wrap items-center justify-between gap-x-2'>
		<div role='group' aria-label={hasSelection ? '区域样式' : '画笔样式'} className='flex items-center'>
			{compact ? (Object.keys(groupIcons) as Group[]).map(name => {
				const active = tool !== 'crop' && groupFor(tool) === name
				const Icon = active && current ? current.icon : groupIcons[name]
				return <button type='button' key={name} title={name} aria-label={name} aria-expanded={panel === name} aria-pressed={active}
					className='flex h-10 items-center gap-1 rounded-lg px-2 text-sm text-secondary aria-pressed:bg-brand/10 aria-pressed:text-brand'
					onClick={() => { if (name === '贴纸') onTool('emoji'); setPanel(panel === name ? null : name) }}>
					<Icon size={17} />{active ? current?.label : layout !== 'phone' ? name : null}</button>
			}) : modes.map(mode => toolButton(mode, false))}
		</div>
		<div role='group' aria-label='图片操作' className='ml-auto flex items-center'>
			{!compact && <>{actions}<span aria-hidden className='mx-1 h-5 border-l border-border' /></>}
			<Action label='撤销' icon={Undo2} disabled={!canUndo} onClick={() => action(() => onHistory('undo'))} />
			{layout !== 'phone' && redo}
			{compact && <Action label='更多操作' icon={Ellipsis} onClick={() => setPanel(panel === 'more' ? null : 'more')} />}
			<Action label='复制图片' icon={Copy} onClick={() => action(onCopy)} />
			<Action label='下载图片' icon={Download} onClick={() => action(onDownload)} />
		</div>
		{panel && <div role='group' aria-label={group ?? (panel === 'more' ? '更多操作' : current?.label + '设置')}
			className={'absolute top-full z-20 mt-1 flex max-h-[40dvh] w-max max-w-full flex-wrap items-center gap-1.5 overflow-auto rounded-xl border border-border bg-card p-2 text-primary shadow-lg sm:max-w-sm ' + (panel === 'more' ? 'right-0' : 'left-0')}>
			{group && group !== '贴纸' && <div className='flex w-full flex-wrap gap-0.5'>{modes.filter(mode => groupFor(mode) === group).map(mode => toolButton(mode, true))}</div>}
			{panel === 'more' && <>{layout === 'phone' && redo}{actions}</>}
			{strength && strengthLabels[strength].map((label, index) => {
				const value = (index + 1) as MaskStrength
				const patch = { [strength]: value }
				return <button type='button' key={label} className={optionClass} aria-pressed={(style[strength] ?? 2) === value}
					onClick={() => annotation ? onStyle(patch) : choose(patch)}>{label}</button>
			})}
			{options === 'emoji' && <>
				{STICKERS.map(({ emoji, label }) => <button type='button' key={label} title={label} aria-label={label} aria-pressed={!style.imageSticker && style.emoji === emoji}
					className='size-9 rounded-lg text-xl hover:bg-brand/10 aria-pressed:bg-brand/15' onClick={() => choose({ emoji, imageSticker: undefined })}>{emoji}</button>)}
				<ImageStickerPicker onDeleted={onStickerDeleted} selectedId={style.imageSticker?.id} onChoose={imageSticker => choose({ imageSticker })} />
			</>}
			{(options === 'solid' || annotation) && <>
				{Object.entries(colors).map(([name, swatch]) => {
					const active = (annotation || !style.customColor) && color === swatch
					return <button type='button' key={swatch} title={name} aria-label={name} aria-pressed={active}
						style={{ backgroundColor: swatch }} className={`${swatchClass} ${active ? selectedSwatch : ''}`}
						onClick={() => { setColor(swatch, false); setPanel(null) }} />
				})}
				<label title='自定义颜色' className={`${swatchClass} relative grid place-items-center focus-within:ring-2 focus-within:ring-brand/40 ${customColor ? selectedSwatch : ''}`}
					style={{ background: 'conic-gradient(#ef646e 0 60deg, #f9b950 60deg 120deg, #83c56a 120deg 180deg, #4ebeb2 180deg 240deg, #609be4 240deg 300deg, #ae82d5 300deg)' }}>
					{customColor && <span aria-hidden className='size-3 rounded-full border border-white' style={{ backgroundColor: color }} />}
					<input type='color' aria-label='自定义颜色' value={color}
						aria-description={customColor ? '当前已选中自定义颜色' : undefined}
						onClick={() => { if (!annotation && !style.customColor) onStyle({ customColor: true }) }}
						onChange={event => setColor(event.target.value, true)}
						className='absolute inset-0 h-full w-full cursor-pointer opacity-0' />
				</label>
			</>}
		</div>}
	</div>
}
