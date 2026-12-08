export type MaskMode = 'mosaic' | 'blur' | 'emoji' | 'solid'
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
