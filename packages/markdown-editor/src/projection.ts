import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { searchPanelOpen } from '@codemirror/search'
import { EditorSelection, Facet, RangeSet, StateEffect, StateField, type ChangeSet, type EditorState, type Extension, type Range } from '@codemirror/state'
import { BlockWrapper, Decoration, EditorView, ViewPlugin, keymap, type DecorationSet } from '@codemirror/view'
import type { SyntaxNode, Tree } from '@lezer/common'
import type { MarkdownExtension } from '@lezer/markdown'
import { blockAt, blocksInWindow, groupedSpans, offscreenHeights, restoreWidgetHeights, type Block, type Span } from './block-window'
import { blockEdits } from './block-edit'
import { documentNavigation, documentIndex, linkReferenceKey } from './outline'

// Rules use Lezer source positions. Returning false claims the node and its children.
export type NodeRule = (node: SyntaxNode, display: Display, to: number) => void | false
export type MarkdownFeature = {
	rules?: Record<string, NodeRule>
	parser?: MarkdownExtension
	// If specified, only nodes of this type can open or close a multi-block group.
	groupCandidate?: string
	groupBlocks?: (blocks: Block[], state: EditorState) => Block[]
	extensions?: Extension
}

const hidden = Decoration.replace({})
const prefixes = Facet.define<DecorationSet>()
export const prefix = Decoration.replace({ mdPrefix: true })

function lineStart(view: EditorView, extend: boolean) {
	const range = view.state.selection.main,
		line = view.state.doc.lineAt(range.head)
	let start = line.from
	const marks = view.state.facet(prefixes)[0].iter(start)
	for (; marks.value && marks.from <= start; marks.next()) {
		if (marks.value.spec.mdPrefix && marks.from >= line.from) start = Math.max(start, marks.to)
	}
	if (start === line.from || view.moveToLineBoundary(range, false).head > start) return false
	view.dispatch({ selection: EditorSelection.single(extend ? range.anchor : start, start), userEvent: 'select', scrollIntoView: true })
	return true
}
export class Display {
	readonly marks: Range<Decoration>[] = []
	readonly groups: Range<BlockWrapper>[] = []
	constructor(
		readonly state: EditorState,
		readonly head: number | null,
		readonly index: ReturnType<typeof documentIndex>
	) {}
	get links() { return this.index.links }
	markAbbreviations(node: SyntaxNode) {
		const { pattern, abbreviations } = this.index
		if (!pattern || !/^(Paragraph|Task|Emphasis|StrongEmphasis|Strikethrough|Highlight|DefinitionTerm|DefinitionDescription|(?:ATX|Setext)Heading\d)$/.test(node.name)) return
		let from = node.from
		const mark = (to: number) => {
			for (const match of this.state.sliceDoc(from, to).matchAll(pattern)) {
				this.add(from + match.index, from + match.index + match[0].length, Decoration.mark({ tagName: 'abbr', attributes: { title: abbreviations[match[0]] } }))
			}
		}
		for (let child = node.firstChild; child; child = child.nextSibling) {
			mark(child.from)
			from = child.to
		}
		mark(node.to)
	}
	text(node: Pick<SyntaxNode, 'from' | 'to'>) {
		return this.state.sliceDoc(node.from, node.to)
	}
	active(node: Pick<SyntaxNode, 'from' | 'to'>) {
		return this.head !== null && node.from <= this.head && this.head <= node.to
	}
	searchHit(node: Pick<SyntaxNode, 'from' | 'to'>): [number, number] | undefined {
		const { from, to, empty } = this.state.selection.main
		if (searchPanelOpen(this.state) && !empty && from < node.to && to > node.from)
			return [Math.max(0, from - node.from), Math.min(to, node.to) - node.from]
	}
	add(from: number, to: number, decoration = hidden) {
		// A search hit inside a rendered object needs its source to be visible.
		const match = this.state.selection.main
		if (!decoration.spec.mdObject && searchPanelOpen(this.state) && !match.empty && match.from < to && match.to > from &&
			(decoration === hidden || decoration === prefix || decoration.spec.widget)) return
		if (from < to) this.marks.push(decoration.range(from, to))
	}
	line(pos: number, className: string, attributes?: Record<string, string>) {
		this.marks.push(Decoration.line({ attributes: { ...attributes, class: className } }).range(this.state.doc.lineAt(pos).from))
	}
	wrap(node: Pick<SyntaxNode, 'from' | 'to'>, tagName: string, rank: number, className?: string, id?: string) {
		const from = this.state.doc.lineAt(node.from).from
		this.groups.push(BlockWrapper.create({ tagName, rank, attributes: { ...(id ? { id } : {}), class: className ? `md-block ${className}` : 'md-block' } }).range(from, node.to))
	}
}

export const presentationFocus = StateEffect.define<boolean>()
export function selectPreview(view: EditorView, anchor: number, head: number) {
	view.dispatch({ selection: { anchor, head }, effects: presentationFocus.of(true) })
	view.focus()
}
const composition = StateEffect.define<boolean>()
export type { Block } from './block-window'
const setWindow = StateEffect.define<Span>()

type Presentation = {
	pinned?: number
	window: Span
	spans: Span[]
	heights: DecorationSet
	tree: Tree
	blocks: Block[]
	index: ReturnType<typeof documentIndex>
	marks: DecorationSet
	groups: RangeSet<BlockWrapper>
	head: number | null
	focused: boolean
	searching: boolean
	deferred: 'composition' | 'parse' | null
}

function includeBlocksAt(target: Set<Block>, blocks: Block[], positions: (number | null)[]) {
	for (const pos of positions) {
		const block = blockAt(blocks, pos)
		if (block) target.add(block)
	}
}

function blocksToRepaint(old: Presentation, blocks: Block[], index: Presentation['index'], head: number | null, changes: ChangeSet) {
	const erase = new Set<Block>()
	const draw = new Set<Block>()
	if (blocks !== old.blocks) {
		const reusable = new Map<number, Block>()
		const sameDefinitions = index.linksKey === old.index.linksKey && index.abbreviationsKey === old.index.abbreviationsKey
		for (const block of old.blocks) {
			erase.add(block)
			if (sameDefinitions && !changes.touchesRange(block.from, block.to)) reusable.set(changes.mapPos(block.from, 1), block)
		}
		for (const block of blocks) {
			const match = reusable.get(block.from)
			if (match && changes.mapPos(match.to) === block.to && block.node.tree && match.node.tree === block.node.tree) erase.delete(match)
			else draw.add(block)
		}
		if (old.index !== index) {
			includeBlocksAt(erase, old.blocks, old.index.contents)
			includeBlocksAt(draw, blocks, index.contents)
		}
	}
	// Moving the caret only invalidates the blocks it enters and leaves.
	includeBlocksAt(erase, old.blocks, [old.head, head === null ? null : changes.invertedDesc.mapPos(head)])
	includeBlocksAt(draw, blocks, [head, old.head === null ? null : changes.mapPos(old.head)])
	return { erase, draw }
}

function replaceDecorations(previous: Presentation, erase: Set<Block>, next: Display, changes: ChangeSet) {
	let { marks, groups } = previous
	const removed = [...erase].sort((a, b) => a.from - b.from)
	for (let i = 0; i < removed.length; i++) {
		const { from } = removed[i]
		let to = removed[i].to
		while (i + 1 < removed.length && removed[i + 1].from <= to + 1) to = removed[++i].to
		const filter = { filterFrom: from, filterTo: to, filter: (start: number) => start < from || start > to }
		marks = marks.update(filter)
		groups = groups.update(filter)
	}
	return {
		marks: marks.map(changes).update({ add: next.marks, sort: true }),
		groups: groups.map(changes).update({ add: next.groups, sort: true })
	}
}

function editingState(state: EditorState, focused: boolean) {
	const searching = searchPanelOpen(state) && !state.selection.main.empty
	const head = focused || searching ? state.selection.main.head : null
	const pinned = state.facet(blockEdits).position ?? head ?? undefined
	return { searching, head, pinned }
}

export function presentation(features: readonly MarkdownFeature[]): Extension {
	const rules = new Map<string, NodeRule[]>()
	for (const feature of features)
		for (const [name, rule] of Object.entries(feature.rules ?? {})) {
			rules.set(name, [rule, ...(rules.get(name) ?? [])])
		}
	function paint(state: EditorState, blocks: Iterable<Block>, head: number | null, index: Presentation['index']) {
		const display = new Display(state, head, index)
		function visit(node: SyntaxNode, to = node.to) {
			if (rules.get(node.name)?.some(rule => rule(node, display, to) === false)) return
			display.markAbbreviations(node)
			for (let child = node.firstChild; child; child = child.nextSibling) visit(child)
		}
		for (const block of blocks) visit(block.node, block.to)
		return display
	}

	function initial(state: EditorState, focused = false, region?: Span): Presentation {
		const lineCount = state.facet(EditorView.viewportLineCount) || state.doc.lines
		const window = region ?? { from: 0, to: state.doc.line(Math.min(state.doc.lines, lineCount)).to }
		const { searching, head, pinned } = editingState(state, focused)
		const tree = syntaxTree(state), spans = groupedSpans(state, tree, features)
		const blocks = blocksInWindow(state, tree, spans, window, pinned)
		const index = documentIndex(state, tree)
		const { marks, groups } = paint(state, blocks, head, index)
		return {
			tree, spans, window, pinned, blocks, index, head, focused, searching,
			deferred: null,
			heights: Decoration.none,
			marks: Decoration.set(marks, true),
			groups: BlockWrapper.set(groups, true)
		}
	}
	const field = StateField.define<Presentation>({
		create: state => initial(state),
		update(old, tr) {
			const focused = tr.effects.find(e => e.is(presentationFocus))?.value ?? old.focused
			const composing = tr.effects.find(e => e.is(composition))?.value ?? (old.deferred === 'composition')
			const mappedWindow = tr.docChanged ? { from: tr.changes.mapPos(old.window.from), to: tr.changes.mapPos(old.window.to) } : old.window
			const window = tr.effects.find(e => e.is(setWindow))?.value ?? mappedWindow
			const tree = syntaxTree(tr.state)
			// A time-sliced parse can temporarily end before the edited block. Keep
			// its mapped presentation until the parser covers the visible source.
			const overlap = window.to >= mappedWindow.from && window.from <= mappedWindow.to
			const waiting = tree.length < window.to && overlap &&
				(old.deferred || tr.docChanged && old.tree.length >= old.window.to && tr.changes.touchesRange(old.window.from, old.window.to) !== 'cover')
			if (composing || waiting) return {
				...old, deferred: composing ? 'composition' : 'parse', focused, window,
				heights: old.heights.map(tr.changes), marks: old.marks.map(tr.changes), groups: old.groups.map(tr.changes)
			}
			if (old.deferred) return initial(tr.state, focused, window)
			const { searching, head, pinned } = editingState(tr.state, focused)
			const parsed = tr.docChanged || tree !== old.tree
			const outside = (pos?: number) => pos !== undefined && (pos < window.from || pos > window.to)
			const rebuildBlocks = parsed || window.from !== old.window.from || window.to !== old.window.to ||
				pinned !== old.pinned && (outside(pinned) || outside(old.pinned))
			if (!rebuildBlocks && head === old.head && searching === old.searching && !(searching && tr.selection)) return old
			const spans = parsed ? groupedSpans(tr.state, tree, features) : old.spans
			const blocks = rebuildBlocks ? blocksInWindow(tr.state, tree, spans, window, pinned) : old.blocks
			const index = parsed ? documentIndex(tr.state, tree) : old.index
			const { erase, draw } = blocksToRepaint(old, blocks, index, head, tr.changes)
			let heights = old.heights
			if (tr.docChanged) heights = Decoration.none
			else if (rebuildBlocks) heights = offscreenHeights(old.heights, old.marks, erase, blocks, window, pinned)

			const next = paint(tr.state, draw, head, index)
			if (!tr.docChanged) restoreWidgetHeights(next.marks, old.heights)
			return {
				tree, spans, window, pinned, heights, blocks, index, head, focused, searching, deferred: null,
				...replaceDecorations(old, erase, next, tr.changes)
			}
		},
		provide: field => [
			prefixes.from(field, s => s.marks),
			EditorView.decorations.from(field, s => s.marks),
			EditorView.decorations.from(field, s => s.heights),
			EditorView.blockWrappers.from(field, s => s.groups)
		]
	})
	return [
		field,
		ViewPlugin.define(view => {
			let frame = 0, resumeTimer = 0
			let lastScroll: { target: Element; top: number; time: number } | undefined
			let checked: Presentation | undefined, missing = false
			function resolveReferences(model: Presentation) {
				const state = view.state
				if (model.tree.length >= state.doc.length || model.deferred) return
				if (model !== checked) {
					checked = model
					missing = false
					model.tree.iterate({ ...model.window, enter(node) {
						if (missing) return false
						if (node.name === 'Link' || node.name === 'Image') {
							const key = linkReferenceKey(node.node, state)
							if (key && !model.index.links[key]) missing = true
						}
					} })
				}
				if (!missing) return
				const upto = Math.min(state.doc.length, Math.max(model.tree.length * 2, model.tree.length + 65536))
				if (ensureSyntaxTree(state, upto, 6)) view.dispatch({})
				sync()
			}
			function resumeLayout() {
				window.clearTimeout(resumeTimer)
				resumeTimer = 0
				sync()
			}
			function sync() {
				if (frame || resumeTimer) return
				frame = window.requestAnimationFrame(() => {
					frame = 0
					if (resumeTimer) return
					const { from, to } = view.viewport, old = view.state.field(field).window
					// Keep the last formatted window until the parser covers the new one.
					// Removing its decorations early changes line heights during a seek.
					if (syntaxTree(view.state).length < to) return
					if (from === old.from && to === old.to) {
						resolveReferences(view.state.field(field))
						return
					}
					view.dispatch({ effects: setWindow.of({ from, to }) })
					resolveReferences(view.state.field(field))
				})
			}
			sync()
			return {
				scroll(event: Event) {
					const target = event.target === document ? document.scrollingElement : event.target
					const windowLines = view.state.facet(EditorView.viewportLineCount)
					if (!windowLines || view.state.doc.lines <= 3 * windowLines || !(target instanceof Element)) return
					const top = target.scrollTop, time = event.timeStamp
					const speed = lastScroll?.target === target ? Math.abs(top - lastScroll.top) / Math.max(1, time - lastScroll.time) : 0
					// At one screen per 120 ms, skip the windows the gesture passes through.
					// Existing rows stay formatted. Newly exposed rows already contain their source.
					if (speed > target.clientHeight / 120) {
						window.clearTimeout(resumeTimer)
						resumeTimer = window.setTimeout(resumeLayout, 100)
					}
					lastScroll = { target, top, time }
				},
				update(update) {
					if (resumeTimer && (update.docChanged || update.selectionSet)) resumeLayout()
					if (update.viewportChanged || update.docChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) sync()
				},
				destroy() {
					window.clearTimeout(resumeTimer)
					window.cancelAnimationFrame(frame)
				}
			}
		}, { eventObservers: { scroll(event) { this.scroll(event) } } }),
		documentNavigation(state => state.field(field).index.headings),
		keymap.of([
			{ key: 'Home', mac: 'Mod-ArrowLeft', run: v => lineStart(v, false), shift: v => lineStart(v, true) },
			{ mac: 'Home', run: v => lineStart(v, false), shift: v => lineStart(v, true) }
		]),
		EditorView.focusChangeEffect.of((_, on) => presentationFocus.of(on)),
		EditorView.domEventObservers({
			compositionstart(_, view) {
				view.dispatch({ effects: composition.of(true) })
			},
			compositionend(_, view) {
				queueMicrotask(() => {
					if (view.dom.isConnected) view.dispatch({ effects: composition.of(false) })
				})
			}
		})
	]
}
