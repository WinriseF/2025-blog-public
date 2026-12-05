import { sourceMode } from './editing-mode'
import { leaveBlock } from './writing'
import { blockedReplacement } from './block-edit'
import { invertedEffects } from '@codemirror/commands'
import { ParseContext, syntaxTree } from '@codemirror/language'
import { EditorState, StateEffect, StateField, type ChangeSpec } from '@codemirror/state'
import { keymap, type EditorView } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import type { MarkdownConfig } from '@lezer/markdown'

function openingFence(text: string) {
	const match = /^((?:[ \t]*>[ \t]*|[ \t]*(?:[-+*]|\d+[.)])[ \t]+)*[ \t]*)(`{3,}|~{3,}|\$\$)(.*)$/.exec(text)
	return match && !(match[2][0] === '`' && match[3].includes('`')) && !(match[2] === '$$' && match[3].trim()) ? match : null
}

function enclosing(state: EditorState, pos: number, names: readonly string[], side: -1 | 1 = -1) {
	let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side)
	while (node && !names.includes(node.name)) node = node.parent
	return node
}

const continuation = (prefix: string) => prefix.replace(/[^\s>]/g, ' ')

const confirmFence = StateEffect.define<number>()
const restoreDrafts = StateEffect.define<readonly number[]>({ map: (positions, changes) => positions.map(pos => changes.mapPos(pos, 1)) })
const fenceDrafts = StateField.define<readonly number[]>({
	create: () => [],
	update(old, tr) {
		// Undo/redo must restore the draft interpretation as well as the text.
		const restored = tr.effects.filter(e => e.is(restoreDrafts)).at(-1)?.value
		if (restored) return restored
		if (!tr.docChanged) return old
		if (tr.startState.facet(sourceMode)) return []
		const drafts: number[] = []
		for (const pos of old) {
			if (tr.effects.some(e => e.is(confirmFence) && e.value === pos)) continue
			const line = tr.newDoc.lineAt(tr.changes.mapPos(pos, 1))
			const match = openingFence(line.text)
			if (match) drafts.push(line.from + match[1].length)
		}
		// Only a newly typed opening line is a draft; pasted complete Markdown
		// and existing code blocks keep their ordinary Markdown semantics.
		if (tr.isUserEvent('input') && tr.newSelection.main.empty) {
			const line = tr.newDoc.lineAt(tr.newSelection.main.head)
			const match = openingFence(line.text)
			let singleLine = true
			tr.changes.iterChanges((_from, _to, _start, _end, inserted) => { if (inserted.lines > 1) singleLine = false })
			if (match && singleLine) {
				const pos = line.from + match[1].length
				const oldPos = tr.changes.invertedDesc.mapPos(pos, -1)
				const node = enclosing(tr.startState, oldPos, ['FencedCode', 'CodeBlock', 'DisplayMath'])
				if (!node && !drafts.includes(pos) && !openingFence(tr.startState.doc.lineAt(oldPos).text)) drafts.push(pos)
			}
		}
		return drafts
	}
})
const fenceDraftHistory = invertedEffects.of(tr => {
	const before = tr.startState.field(fenceDrafts), after = tr.state.field(fenceDrafts)
	return before.length !== after.length || before.some((pos, i) => pos !== after[i]) ? [restoreDrafts.of(before)] : []
})
const draftParser: MarkdownConfig = {
	defineNodes: [{ name: 'FenceDraft', block: true }],
	parseBlock: [{
		name: 'FenceDraft', before: 'FencedCode',
		endLeaf(cx, line) {
			return isFenceDraft(cx.lineStart + line.pos)
		},
		parse(cx, line) {
			const from = cx.lineStart + line.pos
			if (!isFenceDraft(from)) return false
			cx.addElement(cx.elt('FenceDraft', from, cx.lineStart + line.text.length))
			cx.nextLine()
			return true
		}
	}]
}

export function isFenceDraft(from: number) {
	return ParseContext.get()?.state.field(fenceDrafts, false)?.includes(from) ?? false
}

function completeFence(view: EditorView) {
	const { state } = view
	const selection = state.selection.main
	if (state.readOnly || !selection.empty || state.selection.ranges.length !== 1) return false
	const pos = selection.head, line = state.doc.lineAt(pos)
	if (pos !== line.to) return false
	const node = enclosing(state, pos, ['FencedCode', 'FenceDraft', 'MathDraft'])
	if (!node || node.from < line.from) return false
	if (node.name === 'FencedCode' && node.getChildren('CodeMark').length !== 1) return false
	const match = openingFence(line.text)
	if (!match) return false
	// Preserve indentation and blockquote prefixes on the new code and closing lines.
	const prefix = continuation(match[1])
	view.dispatch({ changes: { from: pos, insert: `\n${prefix}\n${prefix}${match[2]}` }, selection: { anchor: pos + 1 + prefix.length }, effects: confirmFence.of(node.from), userEvent: 'input', scrollIntoView: true })
	// History's default redo position is the end of the inserted closing fence.
	view.dispatch({ selection: view.state.selection, userEvent: 'select' })
	return true
}

// Fenced code is a pair of delimiters around editable content, not two
// independent hidden lines. All boundary deletions operate on that pair.
function pairedFence(state: EditorState, pos: number) {
	const names = ['FencedCode', 'DisplayMath']
	const node = enclosing(state, pos, names, 1) ?? enclosing(state, pos, names)
	if (!node || node.name === 'FencedCode' && node.getChildren('CodeMark').length !== 2) return
	const doc = state.doc, open = doc.lineAt(node.from), close = doc.lineAt(node.to)
	if (open.number === close.number) return
	const prefix = state.sliceDoc(open.from, node.from), indent = continuation(prefix)
	const first = open.number + 1 < close.number ? doc.line(open.number + 1) : null
	const last = first ? doc.line(close.number - 1) : null
	const leading = first?.text.startsWith(indent) ? indent.length : 0
	return { node, open, close, first, last, start: (first?.from ?? close.from) + leading, end: last?.to ?? close.from, prefix }
}

type Fence = NonNullable<ReturnType<typeof pairedFence>>
const emptyFence = (state: EditorState, block: Fence) => !block.node.getChildren(block.node.name === 'DisplayMath' ? 'MathLine' : 'CodeText').some(part => state.sliceDoc(part.from, part.to).trim())

function removeEmptyFence(view: EditorView, block: Fence) {
	view.dispatch({
		changes: { from: block.open.from, to: block.close.to, insert: block.prefix },
		selection: { anchor: block.open.from + block.prefix.length },
		userEvent: 'delete', scrollIntoView: true
	})
	return true
}

function moveCaret(view: EditorView, anchor: number) {
	view.dispatch({ selection: { anchor }, userEvent: 'select', scrollIntoView: true })
	return true
}

function deleteFence(view: EditorView, backwards: boolean) {
	const { state } = view, selection = state.selection.main
	if (state.readOnly || !selection.empty || state.selection.ranges.length !== 1) return false
	const pos = selection.head, line = state.doc.lineAt(pos)
	const block = pairedFence(state, pos)
	if (block && (line.number === block.open.number || line.number === block.close.number ||
		(backwards ? line.number === block.first?.number && pos <= block.start : line.number === block.last?.number && pos === block.end))) {
		if (emptyFence(state, block)) return removeEmptyFence(view, block)
		if (block.node.name === 'DisplayMath') return false
		// At the boundary of non-empty code, move outside instead of damaging a fence.
		const outside = backwards ? block.open.number - 1 : block.close.number + 1
		if (outside > 0 && outside <= state.doc.lines) {
			const target = state.doc.line(outside)
			return moveCaret(view, backwards ? target.to : target.from)
		}
		return true
	}
	// The newline just outside a hidden delimiter must not be merged into it.
	if (backwards ? pos !== line.from || line.number === 1 : pos !== line.to || line.number === state.doc.lines) return false
	const neighbor = state.doc.line(line.number + (backwards ? -1 : 1))
	const adjacent = pairedFence(state, backwards ? neighbor.to : neighbor.from)
	if (!adjacent || neighbor.number !== (backwards ? adjacent.close.number : adjacent.open.number)) return false
	if (emptyFence(state, adjacent)) return removeEmptyFence(view, adjacent)
	if (adjacent.node.name === 'DisplayMath') return false
	return moveCaret(view, backwards ? adjacent.end : adjacent.start)
}

function leaveCode(view: EditorView) {
	const block = pairedFence(view.state, view.state.selection.main.head)
	if (!block || block.node.name !== 'FencedCode' || view.state.readOnly) return false
	leaveBlock(view, block.close.to, 1)
	return true
}

// Only validated whole-object commands may write a structural boundary.
const protectBlocks = EditorState.transactionFilter.of(tr => {
	if (!tr.docChanged || tr.isUserEvent('undo') || tr.isUserEvent('redo')) return tr
	const growth = new Map<number, { marks: SyntaxNode[]; length: number; char: string }>()
	let blocked = false
	tr.changes.iterChanges((from, to, start, end, insert) => {
		if (blocked) return
		syntaxTree(tr.startState).iterate({ from, to, enter(ref) {
			if (ref.name !== 'DisplayMath' && ref.name !== 'FencedCode') return
			const node = ref.node
			if (from <= node.from && to >= node.to) return false
			if (from === to && (from === node.to && insert.line(1).text === '' ||
				from === node.from && insert.line(insert.lines).text === '')) return false
			const doc = tr.startState.doc
			const bodyStart = doc.lineAt(node.from).to + 1
			const bodyEnd = doc.lineAt(node.to).from - 1
			const inside = from >= bodyStart && to <= bodyEnd
			if (ref.name === 'DisplayMath' && tr.isUserEvent('input.block')) return false
			const marks = node.getChildren('CodeMark')
			if (ref.name === 'FencedCode' && marks.length !== 2) return false
			const marker = marks.length ? tr.startState.sliceDoc(marks[0].from, marks[0].to) : '$$'
			if (!inside) {
				const info = node.getChild('CodeInfo')
				const languageEdit = marks.length && from >= marks[0].to && to <= (info?.to ?? marks[0].to)
				const header = tr.newDoc.lineAt(tr.changes.mapPos(node.from, -1))
				blocked = !(languageEdit && insert.lines === 1 && openingFence(header.text)?.[2] === marker)
				return false
			}
			// Only changed lines can introduce a new closing delimiter.
			const first = tr.newDoc.lineAt(start).number, last = tr.newDoc.lineAt(end).number
			for (let n = first; n <= last; n++) {
				const candidate = openingFence(tr.newDoc.line(n).text)
				if (!candidate || candidate[2][0] !== marker[0] || candidate[3].trim()) continue
				if (marker === '$$') { blocked = true; break }
				const length = candidate[2].length + 1
				if (length > (growth.get(node.from)?.length ?? marker.length)) {
					growth.set(node.from, { marks, length, char: marker[0] })
				}
			}
			return false
		} })
	})
	if (blocked) return tr.isUserEvent('input.replace') ? { effects: blockedReplacement.of() } : []
	const repairs: ChangeSpec[] = []
	for (const { marks, length, char } of growth.values()) {
		for (const mark of marks) if (mark.to - mark.from < length) {
			repairs.push({ from: tr.changes.mapPos(mark.from), to: tr.changes.mapPos(mark.to), insert: char.repeat(length) })
		}
	}
	return repairs.length ? [tr, { changes: repairs, sequential: true }] : tr
})

export const fenceEditing = {
	parser: draftParser,
	state: [fenceDrafts, fenceDraftHistory],
	extensions: [protectBlocks, keymap.of([
		{ key: 'Enter', run: completeFence },
		{ key: 'Mod-Enter', run: leaveCode },
		{ key: 'Backspace', run: view => deleteFence(view, true) },
		{ key: 'Delete', run: view => deleteFence(view, false) }
	])]
}
