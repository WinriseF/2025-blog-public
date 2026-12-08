export const annotationModes = ['rectangle', 'ellipse', 'arrow', 'line', 'pen', 'highlight', 'text', 'number'] as const
export type AnnotationMode = (typeof annotationModes)[number]
export type MaskMode = 'mosaic' | 'blur' | 'emoji' | 'solid' | AnnotationMode
export type EditorTool = MaskMode | 'crop'
export type MaskSource = 'auto' | 'manual'
export type MaskStrength = 1 | 2 | 3

export type ImageSticker = { id: string; bitmap: ImageBitmap }

export type MaskStyle = {
	mode: MaskMode
	mosaicSize: MaskStrength
	blurStrength: MaskStrength
	emoji: string
	imageSticker?: ImageSticker
	color: string
	customColor?: boolean
	ink?: string
	weight?: MaskStrength
	textSize?: MaskStrength
}

export type Rect = {
	x: number
	y: number
	width: number
	height: number
}

export type MaskItem = Rect & MaskStyle & {
	id: string
	source: MaskSource
	// Path coordinates are relative to this item's bounds so moves and resizes preserve the stroke.
	points?: { x: number; y: number }[]
	text?: string
	number?: number
	unit?: number
}

export type LoadedImage = {
	file: File
	name: string
	type: string
	id: number
	width: number
	height: number
	bitmap: ImageBitmap
}

export const MIN_MASK_SIZE = 40
