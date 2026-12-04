import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { EditorSelection, type ChangeSpec } from '@codemirror/state'
import { isolateHistory, redo, undo } from '@codemirror/commands'
import { keymap, type EditorView } from '@codemirror/view'
import { headingParts } from './outline'
import type { SyntaxNode } from '@lezer/common'

function toggleFormat(view: EditorView, bold: boolean) {
	const { state } = view, sel = state.selection.main
	if (state.readOnly || sel.empty || state.selection.ranges.length !== 1) return false
	const tree = ensureSyntaxTree(state, sel.to, 100) ?? syntaxTree(state)
	const kind = bold ? 'StrongEmphasis' : 'Emphasis'
	const spans: { left: number; right: number; open?: SyntaxNode; close?: SyntaxNode }[] = []
	function add(from: number, to: number) {
		if (from >= to) return
		const selected = state.sliceDoc(from, to)
		from += selected.length - selected.trimStart().length
		to -= selected.length - selected.trimEnd().length
		if (from >= to) return
		let literal = false
		tree.iterate({ from, to, enter(node) {
			if (node.from >= to || node.to <= from) return false
			if (['FencedCode', 'CodeBlock', 'DisplayMath', 'Table', 'HTMLBlock'].includes(node.name)) literal = true
			if (node.name === 'InlineCode' || node.name === 'URL') {
				if (from >= node.from || to <= node.to) literal = true
			}
		} })
		if (literal) return
		let left = from, right = to
		for (let node: SyntaxNode | null = tree.resolveInner(from, 1); node; node = node.parent) {
			if (node.name !== 'Emphasis' && node.name !== 'StrongEmphasis') continue
			const open = node.firstChild!, close = node.lastChild!
			if ((open.to !== left && node.from !== left) || (close.from !== right && node.to !== right)) continue
			if (node.name === kind) {
				spans.push({ left, right, open, close })
				return
			}
			left = node.from
			right = node.to
		}
		spans.push({ left, right })
	}
	if (state.doc.lineAt(sel.from).number === state.doc.lineAt(sel.to).number) add(sel.from, sel.to)
	else {
		// Format prose inside each block, leaving list, quote, heading and fence syntax in place.
		tree.iterate({ from: sel.from, to: sel.to, enter(ref) {
			let from = ref.from, to = ref.to
			if (/^(ATX|Setext)Heading\d$/.test(ref.name)) {
				const heading = headingParts(ref.node, state)
				from = heading.start
				to = heading.titleEnd
			} else if (ref.name === 'Task') from = ref.node.getChild('TaskMarker')?.to ?? from
			else if (ref.name !== 'Paragraph') return
			from = Math.max(from, sel.from)
			to = Math.min(to, sel.to)
			// A selection can start or end inside a continuation line's quote markers.
			for (const mark of ref.node.getChildren('QuoteMark')) {
				if (from <= mark.to && state.doc.lineAt(from).number === state.doc.lineAt(mark.from).number) from = mark.to
				if (to >= mark.from && to <= mark.to + 1) to = Math.min(to, state.doc.lineAt(mark.from).from)
			}
			add(from, to)
			return false
		} })
	}
	if (!spans.length) return true
	const remove = spans.every(span => span.open)
	const edits: ChangeSpec[] = [], mark = bold ? '**' : '*'
	for (const { left, right, open, close } of spans) {
		if (remove && open && close) edits.push({ from: open.from, to: open.to }, { from: close.from, to: close.to })
		else if (!open) edits.push({ from: left, insert: mark }, { from: right, insert: mark })
	}
	const changes = state.changes(edits)
	const start = changes.mapPos(sel.from, 1), end = changes.mapPos(sel.to, -1)
	view.dispatch({ changes, selection: EditorSelection.single(sel.anchor > sel.head ? end : start, sel.anchor > sel.head ? start : end),
		userEvent: 'input.format', annotations: isolateHistory.of('full') })
	return true
}

type Direction = -1 | 1
function blockOnLine(view: EditorView, number: number) {
	const line = view.state.doc.line(number)
	const indent = Math.max(0, line.text.search(/\S/))
	let node: SyntaxNode | null = syntaxTree(view.state).resolveInner(line.from + indent, 1)
	while (node && !['DisplayMath', 'Table', 'FencedCode'].includes(node.name)) node = node.parent
	return node
}
function enter(view: EditorView, node: SyntaxNode, dir: Direction) {
	const doc = view.state.doc, first = doc.lineAt(node.from), last = doc.lineAt(node.to)
	let anchor = dir === 1 ? node.from : node.to
	if (node.name === 'FencedCode') {
		if (node.getChildren('CodeMark').length !== 2 || last.number - first.number < 2) return false
		anchor = dir === 1 ? doc.line(first.number + 1).from : doc.line(last.number - 1).to
	}
	view.dispatch({ selection: { anchor }, scrollIntoView: true, userEvent: 'select' })
	view.focus()
	if (node.name !== 'FencedCode') {
		const focusObject = () => {
			for (const dom of view.contentDOM.querySelectorAll<HTMLElement>('.md-object')) {
				if (view.posAtDOM(dom) !== node.from) continue
				if (node.name === 'DisplayMath') dom.dispatchEvent(new CustomEvent('md-enter-formula', { detail: dir }))
				else {
					const cells = dom.querySelectorAll<HTMLElement>('.md-cell')
					const cell = cells[dir === 1 ? 0 : cells.length - 1]
					cell?.focus()
					if (cell) window.getSelection()?.collapse(cell, dir === 1 ? 0 : cell.childNodes.length)
				}
				return !!dom.firstElementChild
			}
			return false
		}
		if (!focusObject()) requestAnimationFrame(() => { if (view.dom.isConnected && view.state.selection.main.head === anchor) focusObject() })
	}
	return true
}

// At a document edge, accept the first input before adding a paragraph to the source.
function edgeParagraph(view: EditorView, dir: Direction) {
	const original = view.state.doc
	const pos = dir === 1 ? original.length : 0
	const field = document.createElement('textarea')
	field.rows = 1
	field.className = 'md-edge-paragraph'
	field.setAttribute('aria-label', dir === 1 ? '文末续写' : '文首输入')
	const commit = () => {
		if (view.state.readOnly || original !== view.state.doc || !field.value) return
		const insert = dir === 1 ? '\n\n' + field.value : field.value + '\n\n'
		const anchor = pos + (dir === 1 ? 2 : 0) + field.value.length
		view.dispatch({ changes: { from: pos, insert }, selection: { anchor }, userEvent: 'input.type',
			annotations: isolateHistory.of('full'), scrollIntoView: true })
		view.focus()
	}
	field.oninput = event => { if (!(event as InputEvent).isComposing) commit() }
	field.addEventListener('compositionend', () => queueMicrotask(commit))
	field.onblur = () => field.remove()
	field.onkeydown = event => {
		if (event.isComposing) return
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
			event.preventDefault()
			view.focus()
			;(event.shiftKey ? redo : undo)(view)
		} else if (event.key === 'Escape' || event.key === (dir === 1 ? 'ArrowUp' : 'ArrowDown') || event.key === 'Backspace' && !field.value) {
			event.preventDefault()
			view.focus()
			const node = blockOnLine(view, dir === 1 ? view.state.doc.lines : 1)
			if (node) enter(view, node, dir === 1 ? -1 : 1)
		}
	}
	if (dir === 1) view.scrollDOM.after(field)
	else view.scrollDOM.before(field)
	field.focus()
}

export function leaveBlock(view: EditorView, edge: number, dir: Direction) {
	const doc = view.state.doc, next = doc.lineAt(edge).number + dir
	if (next > 0 && next <= doc.lines) {
		const adjacent = blockOnLine(view, next)
		if (adjacent && enter(view, adjacent, dir)) return
		const line = doc.line(next)
		view.dispatch({ selection: { anchor: dir === 1 ? line.from : line.to }, scrollIntoView: true })
	} else if (!view.state.readOnly) {
		edgeParagraph(view, dir)
		return
	}
	view.focus()
}

function vertical(view: EditorView, dir: Direction) {
	const { state } = view, selection = state.selection.main
	if (!selection.empty || view.composing || view.root.activeElement !== view.contentDOM) return false
	const line = state.doc.lineAt(selection.head)
	const edge = dir === 1 ? line.to : line.from
	if (selection.head !== edge) {
		const caret = view.coordsAtPos(selection.head), boundary = view.coordsAtPos(edge, dir === 1 ? -1 : 1)
		if (caret && boundary && Math.abs(caret.top - boundary.top) > view.defaultLineHeight / 2) return false
	}
	const current = blockOnLine(view, line.number)
	if (current?.name === 'FencedCode') {
		if (current.getChildren('CodeMark').length !== 2) return false
		const first = state.doc.lineAt(current.from), last = state.doc.lineAt(current.to)
		if (line.number !== (dir === 1 ? last.number - 1 : first.number + 1)) return false
		leaveBlock(view, dir === 1 ? current.to : current.from, dir)
		return true
	}
	const next = line.number + dir
	if (next < 1 || next > state.doc.lines) return false
	const node = blockOnLine(view, next)
	return node ? enter(view, node, dir) : false
}

export const writingKeys = keymap.of([
	{ key: 'Mod-b', run: view => toggleFormat(view, true) },
	{ key: 'Mod-i', run: view => toggleFormat(view, false) },
	{ key: 'ArrowDown', run: view => vertical(view, 1) },
	{ key: 'ArrowUp', run: view => vertical(view, -1) }
])
