import type { EditorState } from '@codemirror/state'
import { NodeProp } from '@lezer/common'
import type { Block } from './projection'

// CommonMark splits HTML at blank lines. Pair real HTML tags across Markdown blocks
// so one native disclosure owns its summary and everything up to its closing tag.
export function groupDetails(blocks: Block[], state: EditorState): Block[] {
	const starts: number[] = [],
		ends = new Map<number, number>()
	for (const [index, { node }] of blocks.entries()) {
		if (node.name !== 'HTMLBlock') continue
		const html = node.tree?.prop(NodeProp.mounted)?.tree
		html?.iterate({
			enter(tag) {
				if (tag.name !== 'OpenTag' && tag.name !== 'CloseTag' && tag.name !== 'MismatchedCloseTag') return
				const name = tag.node.getChild('TagName')
				if (name && state.sliceDoc(node.from + name.from, node.from + name.to).toLowerCase() === 'details') {
					if (tag.name === 'OpenTag') starts.push(index)
					else {
						const start = starts.pop()
						if (start !== undefined && start < index) ends.set(start, index)
					}
				}
				return false
			}
		})
	}
	if (!ends.size) return blocks
	const result: Block[] = []
	for (let i = 0; i < blocks.length; i++) {
		const first = blocks[i]
		let end = ends.get(i) ?? i
		for (; i < end; i++) end = Math.max(end, ends.get(i + 1) ?? end)
		result.push(first.to === blocks[end].to ? first : { ...first, to: blocks[end].to })
	}
	return result
}
