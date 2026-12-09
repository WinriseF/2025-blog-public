import { DocInput, Language, LanguageSupport } from '@codemirror/language'
import type { Text } from '@codemirror/state'
import { NodeType, Parser, Tree, type Input, type PartialParse, type SyntaxNodeRef, type TreeFragment } from '@lezer/common'
import type { MarkdownParser } from '@lezer/markdown'

// A target size, in source characters. Only a confirmed top-level block boundary can end a segment.
const segmentSize = 64 * 1024
const cacheSize = 4
type Outline = { headings: Tree; definitions: Tree }
type Segment = { from: number; to: number; outline: Outline; draft?: Tree }
const outlines = new WeakMap<Tree, Outline & { completeTo: number }>()
export const completeOutlineEnd = (tree: Tree) => outlines.get(tree)?.completeTo ?? 0
export const outlineTree = (tree: Tree, kind: keyof Outline) => outlines.get(tree)?.[kind] ?? tree

const outlineContainers = new Set(['Document', 'Blockquote', 'OrderedList', 'BulletList', 'ListItem'])

export function visitOutline(tree: Tree, kind: keyof Outline, metadataEnd: number, visit: (node: SyntaxNodeRef) => void, from = 0, to = tree.length) {
	outlineTree(tree, kind).iterate({ from, to, enter(node) {
		if (node.to <= metadataEnd) return false
		if (outlineContainers.has(node.name)) return
		if (node.from >= from && node.from < to) visit(node)
		return false
	} })
}

function anonymous(tree: Tree) {
	return new Tree(NodeType.none, tree.children, tree.positions, tree.length)
}

// Keep syntax needed for global references/navigation and cross-block HTML disclosures.
function summarize(tree: Tree, doc: Text, start: number) {
	const headings: Tree[] = [], headingOffsets: number[] = []
	const definitions: Tree[] = [], definitionOffsets: number[] = []
	let draft = false
	tree.iterate({ enter(ref) {
		if (ref.name === 'FenceDraft' || ref.name === 'MathDraft') draft = true
		if (/^(ATX|Setext)Heading\d$/.test(ref.name)) {
			headings.push(ref.node.toTree())
			headingOffsets.push(ref.from)
			return false
		}
		if (['TableOfContents', 'AbbreviationDefinition', 'LinkReference'].includes(ref.name) ||
			ref.name === 'HTMLBlock' && ref.node.parent?.type.isTop && /<\/?(?:details|div)[\s>]/i.test(doc.sliceString(start + ref.from, start + ref.to))) {
			definitions.push(ref.node.toTree())
			definitionOffsets.push(ref.from)
			return false
		}
		return outlineContainers.has(ref.name)
	} })
	return { outline: { headings: new Tree(NodeType.none, headings, headingOffsets, tree.length),
		definitions: new Tree(NodeType.none, definitions, definitionOffsets, tree.length) }, draft }
}

// The last top-level block in a partial parse may still be open. Its source line is
// the next safe restart point. A null result asks the parser to look further ahead.
function closedPrefix(tree: Tree, doc: Text, from: number) {
	if (from + tree.length >= doc.length) return tree
	const last = tree.topNode.lastChild
	if (!last) return null
	const length = doc.lineAt(from + last.from).from - from
	if (length <= 0) return null

	const children: Tree[] = [], positions: number[] = []
	for (let node = tree.topNode.firstChild; node && node.from < length; node = node.nextSibling) {
		children.push(node.toTree())
		positions.push(node.from)
	}
	return new Tree(tree.type, children, positions, length)
}

class Segments {
	readonly entries: Segment[] = []
	readonly nodes: Tree[] = []
	private readonly recent = new Map<number, Tree>()
	constructor(readonly doc: Text, readonly grammar: MarkdownParser) {}
	get end() { return this.entries.at(-1)?.to ?? 0 }

	reusePrefix(previous: Segments, unchangedEnd: number) {
		// Reparse the segment next to the edit: its last block may merge with the edit.
		for (let i = 0; i + 1 < previous.entries.length && previous.entries[i + 1].to < unchangedEnd; i++) {
			const entry = previous.entries[i]
			if (entry.draft) break // A later edit may close an earlier unfinished delimiter.
			this.add(entry)
		}
	}

	add(entry: Segment) {
		this.entries.push(entry)
		// The outer node exposes its length without loading children, so Lezer's positional
		// queries can cross cold segments. Entering one reproduces its immutable subtree.
		const children = [Tree.empty]
		Object.defineProperty(children, 0, { get: () => this.detail(entry) })
		this.nodes.push(new Tree(NodeType.none, children, [0], entry.to - entry.from))
	}

	private detail(entry: Segment) {
		if (entry.draft) return entry.draft
		let tree = this.recent.get(entry.from)
		if (tree) this.recent.delete(entry.from)
		else tree = anonymous(this.grammar.parse(new DocInput(this.doc), [], [{ from: entry.from, to: entry.to }]))
		this.recent.set(entry.from, tree)
		if (this.recent.size > cacheSize) this.recent.delete(this.recent.keys().next().value!)
		return tree
	}
}

class SegmentedMarkdown extends Parser {
	private readonly versions = new WeakMap<Text, Segments>()
	private readonly published = new WeakMap<Tree, Segments>()
	private readonly root: NodeType
	constructor(private readonly grammar: MarkdownParser) {
		super()
		this.root = grammar.nodeSet.types.find(t => t.name === 'Document')!
	}

	private segmentsFor(doc: Text, fragments: readonly TreeFragment[]) {
		const existing = this.versions.get(doc)
		if (existing) return existing

		const segments = new Segments(doc, this.grammar)
		const first = fragments[0]
		if (first?.from === 0 && first.offset === 0) {
			const previous = this.published.get(first.tree)
			if (previous) segments.reusePrefix(previous, first.to)
		}
		this.versions.set(doc, segments)
		return segments
	}

	private publish(segments: Segments, tail?: Tree) {
		const length = segments.end + (tail?.length ?? 0)
		const partial = tail && anonymous(tail)
		const root = (children: Tree[], positions: number[]) => {
			if (partial) {
				children.push(partial)
				positions.push(segments.end)
			}
			return new Tree(this.root, children, positions, length)
		}
		const result = root(segments.nodes.slice(), segments.entries.map(entry => entry.from))
		const outline = (kind: keyof Outline) => {
			const nodes: Tree[] = [], offsets: number[] = []
			for (const entry of segments.entries) {
				const part = entry.outline[kind]
				if (part.children.length) {
					nodes.push(part)
					offsets.push(entry.from)
				}
			}
			return root(nodes, offsets)
		}
		outlines.set(result, { completeTo: segments.end, headings: outline('headings'), definitions: outline('definitions') })
		this.published.set(result, segments)
		return result
	}

	createParse(input: Input, fragments: readonly TreeFragment[], ranges: readonly { from: number; to: number }[]): PartialParse {
		const fullDocument = ranges.length === 1 && ranges[0].from === 0 && ranges[0].to === input.length
		if (!(input instanceof DocInput) || !fullDocument || input.length <= 2 * segmentSize)
			return this.grammar.startParse(input, fragments, ranges)

		const doc = input.doc
		const segments = this.segmentsFor(doc, fragments)
		const grammar = this.grammar
		const publish = (tail?: Tree) => this.publish(segments, tail)
		let target: number | null = null, probeEnd = segments.end + segmentSize
		let inner: PartialParse | null = null, parseFrom = segments.end, limit = 0
		return {
			get parsedPos() { return segments.end },
			get stoppedAt() { return target },
			stopAt(pos) {
				target = pos
				if (inner && pos < limit) {
					limit = pos
					inner.stopAt(pos)
				}
			},
			advance() {
				const goal = target ?? doc.length, from = segments.end
				if (from >= goal) return publish()
				if (from !== parseFrom) {
					inner = null
					parseFrom = from
					probeEnd = from + segmentSize
				}
				if (!inner) {
					limit = Math.min(probeEnd, goal)
					inner = grammar.startParse(input, [], [{ from, to: doc.length }])
					if (limit < doc.length) inner.stopAt(limit)
				}
				const tree = inner.advance()
				if (!tree) return null
				inner = null
				if (limit === goal && goal !== doc.length) return publish(tree)

				const complete = closedPrefix(tree, doc, from)
				if (!complete) {
					probeEnd = Math.min(doc.length, Math.max(from + 2 * (limit - from), from + tree.length + 1))
					return null
				}
				const end = Math.min(doc.length, from + complete.length)
				const { outline, draft } = summarize(complete, doc, from)
				segments.add({ from, to: end, outline, draft: draft ? anonymous(complete) : undefined })
				return end >= goal ? publish() : null
			}
		}
	}
}

export function segmentedMarkdown(support: LanguageSupport) {
	const { language } = support
	return new LanguageSupport(new Language(language.data, new SegmentedMarkdown(language.parser as MarkdownParser), [], language.name), support.support)
}
