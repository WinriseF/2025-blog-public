import { EditorSelection, Facet, type SelectionRange } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useLayoutEffect } from 'react'

export const sourceMode = Facet.define<boolean, boolean>({ combine: values => values.includes(true) })

// Widgets own native DOM selections. Translate only when crossing the mode boundary.
type Field = { read(target: Element | null): SelectionRange | null; restore(range: SelectionRange): boolean }
const fields = new WeakMap<HTMLElement, Field>()
type SavedSelection = { exact: SelectionRange; dom?: HTMLElement; visible?: SelectionRange }
const savedSelections = new WeakMap<EditorView, SavedSelection>()

export function useModeField(view: EditorView, dom: HTMLElement, field: Field) {
	useLayoutEffect(() => {
		fields.set(dom, field)
		const saved = savedSelections.get(view)
		if (saved && !saved.dom && view.state.selection.main.eq(saved.exact) && field.restore(saved.exact)) {
			saved.dom = dom
			// Delimiters and escape characters can share the same visible caret stop.
			queueMicrotask(() => {
				if (dom.isConnected) saved.visible = fields.get(dom)?.read(dom.ownerDocument.activeElement) ?? undefined
			})
		}
		return () => { fields.delete(dom) }
	})
}

export function fieldSelection(view: EditorView, target = view.dom.ownerDocument.activeElement) {
	for (let el = target; el instanceof HTMLElement && view.dom.contains(el); el = el.parentElement) {
		const range = fields.get(el)?.read(target)
		if (range) {
			const saved = savedSelections.get(view)
			return saved?.dom === el && saved.visible?.eq(range) ? saved.exact : range
		}
	}
	return null
}

export function restoreField(view: EditorView, range?: SelectionRange) {
	if (range) savedSelections.set(view, { exact: range })
	else savedSelections.delete(view)
}

type TextField = HTMLInputElement | HTMLTextAreaElement
export function setInputRange(input: TextField, anchor: number, head: number) {
	input.setSelectionRange(Math.min(anchor, head), Math.max(anchor, head), head < anchor ? 'backward' : 'forward')
}

export function inputRange(input: TextField, offset: (pos: number) => number) {
	const start = offset(input.selectionStart ?? 0), end = offset(input.selectionEnd ?? 0)
	return input.selectionDirection === 'backward' ? EditorSelection.range(end, start) : EditorSelection.range(start, end)
}

// Pin a visible caret to its screen height. When the caret is offscreen, pin the
// first visible text instead, so inspecting a different section doesn't move it.
export function scrollAnchor(view: EditorView, head: number, widget: boolean) {
	const bounds = view.scrollDOM.getBoundingClientRect()
	const top = Math.max(0, bounds.top), bottom = Math.min(window.innerHeight, bounds.bottom)
	if (top >= bottom) return
	const rect = widget ? view.dom.ownerDocument.activeElement?.getBoundingClientRect() : view.coordsAtPos(head)
	if (rect && rect.top >= top && rect.top < bottom) return { pos: head, y: rect.top, atCaret: true }
	const pos = view.posAtCoords({ x: Math.max(0, bounds.left) + 2, y: top + 1 }, false)
	return { pos, y: view.coordsAtPos(pos)?.top ?? top, atCaret: false }
}
