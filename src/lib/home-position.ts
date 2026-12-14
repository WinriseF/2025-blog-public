// The homepage design is centred 24px above the viewport midpoint.
export function homePosition({ offsetX, offsetY }: { offsetX: number | null; offsetY: number | null }, x: number, y: number) {
	return {
		left: `calc(50% + ${offsetX ?? x}px)`,
		top: `calc(50% + ${(offsetY ?? y) - 24}px)`
	}
}
