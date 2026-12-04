import { syntaxTree } from '@codemirror/language'
import { searchPanelOpen } from '@codemirror/search'
import { EditorSelection, Facet, RangeSet, StateEffect, StateField, type EditorState, type Extension, type Range } from '@codemirror/state'
import { BlockWrapper, Decoration, EditorView, keymap, type DecorationSet } from '@codemirror/view'
import type { SyntaxNode, Tree } from '@lezer/common'
import type { MarkdownExtension } from '@lezer/markdown'
import { abbreviation } from './dialects'
import { documentNavigation, frontMatterEnd, headingParts, headingTitle, type Heading } from './outline'

// Rules use Lezer source positions. Returning false claims the node and its children.
export type NodeRule = (node: SyntaxNode, display: Display, to: number) => void | false
export type MarkdownFeature = {
	rules?: Record<string, NodeRule>
	parser?: MarkdownExtension
	groupBlocks?: (blocks: Block[], state: EditorState) => Block[]
	extensions?: Extension
}

type Reference = { href: string; title: string | null }
export const referenceId = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase()
export const unquoteUrl = (url: string) => url.replace(/^<|>$/g, '').replace(/\\([!-/:-@\[-`{-~])/g, '$1')

function documentIndex(state: EditorState, tree: Tree) {
	const links: Record<string, Reference> = Object.create(null)
	const abbreviations: Record<string, string> = Object.create(null)
	const headings: Heading[] = []
	const contents: number[] = []
	const explicit = new Set<string>()
	const metadataEnd = frontMatterEnd(state)
	tree.iterate({
		enter(node) {
			if (node.to <= metadataEnd) return false
			if (/^(ATX|Setext)Heading\d$/.test(node.name)) {
				const { start, titleEnd, attributes } = headingParts(node.node, state)
				const title = headingTitle(node.node, state, start, titleEnd)
				const id = attributes.id ?? title.toLowerCase().replace(/[^\p{L}\p{N}_\s-]/gu, '').trim().replace(/\s+/g, '-')
				if (attributes.id) explicit.add(id)
				headings.push({ from: start, level: Number(node.name.slice(-1)), title, id, explicit: !!attributes.id })
			} else if (node.name === 'TableOfContents') {
				contents.push(node.from)
			} else if (node.name === 'AbbreviationDefinition') {
				const match = abbreviation.exec(state.sliceDoc(node.from, node.to))!
				abbreviations[match[1]] = match[2]
			} else if (node.name === 'LinkReference') {
				const label = node.node.getChild('LinkLabel'),
					url = node.node.getChild('URL'),
					title = node.node.getChild('LinkTitle')
				if (label && url)
					links[referenceId(state.sliceDoc(label.from + 1, label.to - 1))] ??= {
						href: unquoteUrl(state.sliceDoc(url.from, url.to)),
						title: title ? state.sliceDoc(title.from + 1, title.to - 1) : null
					}
			}
			return ['Document', 'Blockquote', 'BulletList', 'OrderedList', 'ListItem'].includes(node.name)
		}
	})
	// Reserve the author's IDs before assigning generated ones in document order.
	const used = explicit, suffixes = new Map<string, number>()
	for (const heading of headings) {
		if (heading.explicit) continue
		const base = heading.id
		let n = suffixes.get(base) ?? 0
		while (used.has(heading.id)) heading.id = base + '-' + ++n
		suffixes.set(base, n)
		used.add(heading.id)
	}
	const names = Object.keys(abbreviations).sort((a, b) => b.length - a.length)
	const alternatives = names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
	const pattern = alternatives ? new RegExp('(?<![\\p{L}\\p{N}_])(?:' + alternatives + ')(?![\\p{L}\\p{N}_])', 'gu') : null
	return {
		links, abbreviations, pattern, headings, contents,
		linksKey: JSON.stringify(links),
		abbreviationsKey: JSON.stringify(abbreviations),
		headingsKey: contents.length ? JSON.stringify(headings) : ''
	}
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

const focus = StateEffect.define<boolean>()
export function selectPreview(view: EditorView, anchor: number, head: number) {
	view.dispatch({ selection: { anchor, head }, effects: focus.of(true) })
	view.focus()
}
const composition = StateEffect.define<boolean>()
export type Block = { node: SyntaxNode; from: number; to: number }
function blocksOf(state: EditorState, tree: Tree, features: readonly MarkdownFeature[]) {
	const blocks: Block[] = []
	for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
		blocks.push({ node, from: state.doc.lineAt(node.from).from, to: node.to })
	}
	return features.reduce((current, feature) => feature.groupBlocks?.(current, state) ?? current, blocks)
}

function blockAt(blocks: Block[], pos: number | null) {
	if (pos === null) return
	let lo = 0,
		hi = blocks.length
	while (lo < hi) {
		const mid = (lo + hi) >>> 1
		if (blocks[mid].to < pos) lo = mid + 1
		else hi = mid
	}
	if (blocks[lo]?.from <= pos) return blocks[lo]
}

type Presentation = {
	tree: Tree
	blocks: Block[]
	index: ReturnType<typeof documentIndex>
	marks: DecorationSet
	groups: RangeSet<BlockWrapper>
	head: number | null
	focused: boolean
	searching: boolean
	composing: boolean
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

	function initial(state: EditorState, focused = false): Presentation {
		const tree = syntaxTree(state),
			blocks = blocksOf(state, tree, features),
			index = documentIndex(state, tree)
		const searching = searchPanelOpen(state) && !state.selection.main.empty
		const head = focused || searching ? state.selection.main.head : null
		const { marks, groups } = paint(state, blocks, head, index)
		return { tree, blocks, index, head, focused, searching, composing: false, marks: Decoration.set(marks, true), groups: BlockWrapper.set(groups, true) }
	}
	const field = StateField.define<Presentation>({
		create: state => initial(state),
		update(old, tr) {
			const focused = tr.effects.find(e => e.is(focus))?.value ?? old.focused
			const composing = tr.effects.find(e => e.is(composition))?.value ?? old.composing
			// Preserve the composing DOM until the browser commits the candidate.
			if (composing) return { ...old, composing, focused, marks: old.marks.map(tr.changes), groups: old.groups.map(tr.changes) }
			if (old.composing) return initial(tr.state, focused)
			const searching = searchPanelOpen(tr.state) && !tr.state.selection.main.empty
			const head = focused || searching ? tr.state.selection.main.head : null
			const tree = syntaxTree(tr.state)
			const changed = tr.docChanged || tree !== old.tree
			if (!changed && head === old.head && searching === old.searching && !(searching && tr.selection)) return old
			const blocks = changed ? blocksOf(tr.state, tree, features) : old.blocks
			const index = changed ? documentIndex(tr.state, tree) : old.index
			const erase = new Set<Block>(),
				draw = new Set<Block>()
			if (changed) {
				const reusable = new Map<number, Block>()
				const sameDefinitions = index.linksKey === old.index.linksKey && index.abbreviationsKey === old.index.abbreviationsKey
				for (const block of old.blocks) {
					erase.add(block)
					if (sameDefinitions && !tr.changes.touchesRange(block.from, block.to)) reusable.set(tr.changes.mapPos(block.from, 1), block)
				}
				for (const block of blocks) {
					const match = reusable.get(block.from)
					if (match && tr.changes.mapPos(match.to) === block.to && block.node.tree && match.node.tree === block.node.tree) erase.delete(match)
					else draw.add(block)
				}
				if (index.contents.length && old.index.headingsKey !== index.headingsKey) {
					for (const pos of old.index.contents) erase.add(blockAt(old.blocks, pos)!)
					for (const pos of index.contents) draw.add(blockAt(blocks, pos)!)
				}
			}
			// Moving the caret only invalidates the blocks it enters and leaves.
			for (const pos of [old.head, head === null ? null : tr.changes.invertedDesc.mapPos(head)]) {
				const block = blockAt(old.blocks, pos)
				if (block) erase.add(block)
			}
			for (const pos of [head, old.head === null ? null : tr.changes.mapPos(old.head)]) {
				const block = blockAt(blocks, pos)
				if (block) draw.add(block)
			}
			const next = paint(tr.state, draw, head, index)
			let { marks, groups } = old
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
				tree, blocks, index, head, focused, searching, composing,
				marks: marks.map(tr.changes).update({ add: next.marks, sort: true }),
				groups: groups.map(tr.changes).update({ add: next.groups, sort: true })
			}
		},
		provide: f => [prefixes.from(f, s => s.marks), EditorView.decorations.from(f, s => s.marks), EditorView.blockWrappers.from(f, s => s.groups)]
	})
	return [
		field,
		documentNavigation(state => state.field(field).index.headings),
		keymap.of([
			{ key: 'Home', mac: 'Mod-ArrowLeft', run: v => lineStart(v, false), shift: v => lineStart(v, true) },
			{ mac: 'Home', run: v => lineStart(v, false), shift: v => lineStart(v, true) }
		]),
		EditorView.focusChangeEffect.of((_, on) => focus.of(on)),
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
