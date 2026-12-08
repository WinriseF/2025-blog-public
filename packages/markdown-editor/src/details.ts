import { syntaxTree } from '@codemirror/language'
import type { EditorState, Range, RangeSet } from '@codemirror/state'
import { BlockWrapper, EditorView } from '@codemirror/view'
import { NodeProp, type Tree } from '@lezer/common'
import { outlineTree } from './segmented-parser'
import type { Block } from './projection'

type Containers = { details: Map<number, number>; alignment: RangeSet<BlockWrapper> }
const cache = new WeakMap<Tree, Containers>()

// Blank lines split HTML into separate Markdown blocks. Pair both kinds of
// containers in the same pass over the parser's HTML tags.
function containers(state: EditorState): Containers {
	const tree = syntaxTree(state), cached = cache.get(tree)
	if (cached) return cached
	const details = new Map<number, number>(), disclosures: number[] = []
	const divs: { from: number; align?: string }[] = [], wrappers: Range<BlockWrapper>[] = []
	const root = outlineTree(tree, 'definitions').topNode
	for (let block = root.firstChild; block; block = block.nextSibling) {
		if (block.name !== 'HTMLBlock') continue
		const { from, to } = block
		const read = (n: { from: number; to: number }) => state.sliceDoc(from + n.from, from + n.to)
		block.tree?.prop(NodeProp.mounted)?.tree.iterate({ enter(tag) {
			if (!['OpenTag', 'CloseTag', 'MismatchedCloseTag'].includes(tag.name)) return
			const name = tag.node.getChild('TagName')
			const kind = name && read(name).toLowerCase()
			const opening = tag.name === 'OpenTag'
			if (kind === 'details') {
				if (opening) disclosures.push(from)
				else {
					const start = disclosures.pop()
					if (start !== undefined && start < from) details.set(start, to)
				}
			} else if (kind === 'div') {
				if (opening) {
					const attr = tag.node.getChildren('Attribute').find(a => a.firstChild && read(a.firstChild).toLowerCase() === 'align')
					const align = attr?.lastChild ? read(attr.lastChild).replace(/^["']|["']$/g, '').toLowerCase() : undefined
					divs.push({ from: from + tag.to, align })
				} else {
					const start = divs.pop()
					if (start?.align && /^(left|right|center|justify)$/.test(start.align) && start.from < from + tag.from)
						wrappers.push(BlockWrapper.create({ tagName: 'div', attributes: { align: start.align } }).range(start.from, from + tag.from))
				}
			}
			return false
		} })
	}
	const result = { details, alignment: BlockWrapper.set(wrappers, true) }
	cache.set(tree, result)
	return result
}

export const htmlAlignment = EditorView.blockWrappers.of(view => containers(view.state).alignment)

export function groupDetails(blocks: Block[], state: EditorState) {
	const { details } = containers(state)
	if (!details.size) return blocks
	const result: Block[] = []
	for (let i = 0; i < blocks.length; i++) {
		const block = blocks[i]
		let end = details.get(block.node.from) ?? block.to
		while (i + 1 < blocks.length && blocks[i + 1].node.from < end) {
			const next = blocks[++i]
			end = Math.max(end, details.get(next.node.from) ?? next.to)
		}
		result.push(end === block.to ? block : { ...block, to: end })
	}
	return result
}
