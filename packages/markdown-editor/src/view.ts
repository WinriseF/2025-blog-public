import { EditorView } from '@codemirror/view'

type Point = { x: number; y: number }
type Hit = { pos: number; assoc: -1 | 1 }

export class MarkdownView extends EditorView {
	override posAtCoords(point: Point, precise: false): number
	override posAtCoords(point: Point): number | null
	override posAtCoords(point: Point, precise = true) {
		return precise ? this.posAndSideAtCoords(point)?.pos ?? null : this.posAndSideAtCoords(point, false).pos
	}

	override posAndSideAtCoords(point: Point, precise: false): Hit
	override posAndSideAtCoords(point: Point): Hit | null
	override posAndSideAtCoords(point: Point, precise = true): Hit | null {
		const { x, y } = point
		const doc = this.contentDOM.ownerDocument
		const row = this.root.elementFromPoint(x, y)?.closest('.cm-line')
		// A rendered row can move before CodeMirror measures it. The browser already
		// knows the text and offset at the pointer, including wrapped lines.
		if (row && this.contentDOM.contains(row)) {
			const bounds = row.getBoundingClientRect()
			const style = getComputedStyle(row)
			const textY = Math.max(bounds.top + parseFloat(style.paddingTop) + 0.5, Math.min(y, bounds.bottom - parseFloat(style.paddingBottom) - 0.5))
			const caret = doc.caretPositionFromPoint?.(x, textY)
			const range = caret ? null : doc.caretRangeFromPoint?.(x, textY)
			const node = caret?.offsetNode ?? range?.startContainer
			if (node && row.contains(node)) {
				const offset = caret?.offset ?? range!.startOffset
				let assoc: -1 | 1 = offset ? -1 : 1
				if (node.nodeType === Node.TEXT_NODE && offset > 0 && offset < node.nodeValue!.length) {
					const previous = doc.createRange()
					previous.setStart(node, offset - 1)
					previous.setEnd(node, offset)
					const box = previous.getBoundingClientRect()
					assoc = x >= box.left && x <= box.right && textY >= box.top && textY <= box.bottom ? -1 : 1
				}
				return { pos: this.posAtDOM(node, offset), assoc }
			}
		}
		return precise ? super.posAndSideAtCoords(point) : super.posAndSideAtCoords(point, false)
	}
}
