import type { CSSProperties } from 'react'
import { ANIMATION_DELAY } from '@/consts'

// The SVG strokes inherit the same delay as the card that contains them.
export function cardEntryStyle(order: number): CSSProperties & { '--card-delay': string } {
	return { '--card-delay': `${order * ANIMATION_DELAY}s` }
}

// The homepage design is centred 24px above the viewport midpoint.
export function homePosition({ offsetX, offsetY }: { offsetX: number | null; offsetY: number | null }, x: number, y: number) {
	return {
		left: `calc(50% + ${offsetX ?? x}px)`,
		top: `calc(50% + ${(offsetY ?? y) - 24}px)`
	}
}
