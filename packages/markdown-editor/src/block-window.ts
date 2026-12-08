import type { EditorState, Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import type { SyntaxNode, Tree } from '@lezer/common'
import type { MarkdownFeature } from './projection'
import { outlineTree } from './segmented-parser'
import { ReactWidget } from './widget'

export type Block = { node: SyntaxNode; from: number; to: number }
export type Span = { from: number; to: number }

// Store only the extent of blocks combined across top-level syntax nodes (such as <details>).
export function groupedSpans(state: EditorState, tree: Tree, features: readonly MarkdownFeature[]): Span[] {
	const grouping = features.filter(feature => feature.groupBlocks)
	if (!grouping.length) return []
	const candidate = grouping.length === 1 && grouping[0].groupCandidate
	let blocks: Block[] = []
	const root = candidate === 'HTMLBlock' ? outlineTree(tree, 'definitions').topNode : tree.topNode
	for (let node = root.firstChild; node; node = node.nextSibling) {
		if (!candidate || node.name === candidate) blocks.push({ node, from: state.doc.lineAt(node.from).from, to: node.to })
	}
	for (const feature of grouping) blocks = feature.groupBlocks!(blocks, state)
	return blocks.filter(block => block.to !== block.node.to).map(({ node, to }) => ({ from: node.from, to }))
}

export function blocksInWindow(state: EditorState, tree: Tree, groups: Span[], window: Span, pinned?: number) {
	const blocks: Block[] = []
	function collect(range: Span) {
		let groupIndex = firstEndingAtOrAfter(groups, range.from)
		const start = Math.min(range.from, groups[groupIndex]?.from ?? range.from)
		const root = tree.topNode
		let node = root.childAfter(Math.max(0, start - 1))
		while (node && node.from <= range.to) {
			const group = groups[groupIndex]
			const grouped = group?.from === node.from
			// Changelogs can have hundreds of linked items in a single list.
			if (!grouped && node.name === 'BulletList') {
				for (let item = node.childAfter(range.from - 1); item && item.from <= range.to; item = item.nextSibling)
					blocks.push({ node: item, from: state.doc.lineAt(item.from).from, to: item.to })
			} else blocks.push({ node, from: state.doc.lineAt(node.from).from, to: grouped ? group.to : node.to })
			if (grouped) {
				node = root.childAfter(group.to)
				groupIndex++
			} else {
				node = node.nextSibling
			}
		}
	}
	const count = state.facet(EditorView.viewportLineCount)
	// At the top there is no preceding gap to absorb reflow. Keep the first
	// screen formatted, but never retain a table or disclosure spanning beyond it.
	const topEnd = count && state.doc.lines > count * 3 ? Math.min(state.doc.line(Math.ceil(count / 4)).to, 16 * 1024) : 0
	if (topEnd && window.from > topEnd) {
		collect({ from: 0, to: topEnd })
		if (blocks.length && blocks[blocks.length - 1].to > topEnd) blocks.pop()
	}
	collect(topEnd && window.from <= topEnd ? { from: 0, to: Math.max(window.to, topEnd) } : window)
	if (pinned !== undefined && !blockAt(blocks, pinned)) {
		collect({ from: pinned, to: pinned })
		blocks.sort((a, b) => a.from - b.from)
	}
	return blocks
}

class MeasuredBlock extends WidgetType {
	constructor(readonly height: number) { super() }
	get estimatedHeight() { return this.height }
	toDOM() {
		const dom = document.createElement('div')
		dom.style.height = this.estimatedHeight + 'px'
		return dom
	}
}

// Both grouped spans and rendered blocks are ordered, non-overlapping source ranges.
function firstEndingAtOrAfter(ranges: readonly Span[], pos: number) {
	let low = 0, high = ranges.length
	while (low < high) {
		const mid = (low + high) >>> 1
		if (ranges[mid].to < pos) low = mid + 1
		else high = mid
	}
	return low
}

export function blockAt(blocks: Block[], pos: number | null) {
	if (pos === null) return
	const block = blocks[firstEndingAtOrAfter(blocks, pos)]
	if (block && block.from <= pos) return block
}

// Evicted block widgets leave only their measured height behind. Live blocks own their layout.
export function offscreenHeights(cached: DecorationSet, marks: DecorationSet, removed: Set<Block>, blocks: Block[], window: Span, pinned?: number) {
	const add: Range<Decoration>[] = []
	for (const block of removed) {
		if (blockAt(blocks, block.from)) continue
		marks.between(block.from, block.to, (from, to, mark) => {
			const height = mark.spec.widget?.estimatedHeight
			if (mark.spec.block && from < to && height > 0 && (to < window.from || from > window.to)) {
				add.push(Decoration.replace({ block: true, widget: new MeasuredBlock(height) }).range(from, to))
			}
		})
	}
	const filterFrom = blockAt(blocks, window.from)?.from ?? window.from
	const filterTo = blockAt(blocks, window.to)?.to ?? window.to
	let heights = cached.update({ filterFrom, filterTo, filter: () => false, add, sort: true })
	if (pinned !== undefined && (pinned < window.from || pinned > window.to)) {
		const active = blockAt(blocks, pinned)
		if (active) heights = heights.update({ filterFrom: active.from, filterTo: active.to, filter: () => false })
	}
	return heights
}

export function restoreWidgetHeights(marks: Range<Decoration>[], heights: DecorationSet) {
	if (!heights.size) return
	for (const mark of marks) {
		const widget = mark.value.spec.widget
		if (!(widget instanceof ReactWidget) || !widget.block) continue
		heights.between(mark.from, mark.to, (from, to, cached) => {
			if (from === mark.from && to === mark.to) widget.rememberHeight(cached.spec.widget.estimatedHeight)
		})
	}
}
