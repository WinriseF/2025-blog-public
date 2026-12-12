import { DocInput } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { Text } from '@codemirror/state'
import { TreeFragment, type Tree } from '@lezer/common'
import { describe, expect, it, vi } from 'vitest'
import { segmentedMarkdown } from '../../packages/markdown-editor/src/segmented-parser'

const native = markdown({ base: markdownLanguage })
const parser = segmentedMarkdown(native).language.parser
const section = [
	'## 标题 🙂', '', '| first | second |', '| --- | --- |', '| x | y |', '',
	'> 1. first', '>    - **nested**', '>    - more', '', 'setext', '---', '',
	'<details>', '', '<summary>Title</summary>', '', 'inside', '', '</details>', '',
	'    indented code', '', '[reference]: /somewhere', ''
].join('\n')
const fence = ['`'.repeat(4) + 'java', ...Array(5000).fill('  // 这是代码，并非 **Markdown**'), '`'.repeat(3), '`'.repeat(4)].join('\n')
const source = section.repeat(650) + '\n' + fence + '\n\n' + section.repeat(650)

function positions(tree: Tree) {
	const rows: string[] = []
	tree.iterate({ enter(n) { rows.push(n.name + ':' + n.from + '-' + n.to) } })
	return rows.join('\n')
}

describe('segmented Markdown parsing', () => {
	it('reconstructs the same nodes and offsets after releasing detailed segments', () => {
		const input = new DocInput(Text.of(source.split('\n')))
		const result = parser.parse(input)
		const expected = native.language.parser.parse(input)
		expect(positions(result)).toBe(positions(expected))
		for (const pos of [source.lastIndexOf('nested'), source.indexOf('并非'), source.indexOf('reference'), source.lastIndexOf('并非')]) {
			const actual = result.resolveInner(pos)
			const node = expected.resolveInner(pos)
			expect([actual.name, actual.from, actual.to]).toEqual([node.name, node.from, node.to])
		}
	})

	it('invalidates boundaries after an edit changes the closing fence', () => {
		const doc = Text.of(source.split('\n'))
		const first = parser.parse(new DocInput(doc))
		const pos = source.indexOf('\n' + '`'.repeat(4) + '\n', source.indexOf('java')) + 1
		const updated = doc.replace(pos, pos + 4, Text.of(['']))
		const reuse = TreeFragment.applyChanges(TreeFragment.addTree(first), [{ fromA: pos, toA: pos + 4, fromB: pos, toB: pos }])
		expect(positions(parser.parse(new DocInput(updated), reuse))).toBe(positions(native.language.parser.parse(new DocInput(updated))))
	})
})

it('publishes a partial tree and safely resumes overlapping requests for the same document', () => {
	const doc = Text.of(source.split('\n'))
	const first = parser.startParse(new DocInput(doc))
	first.advance()
	const second = parser.startParse(new DocInput(doc))
	const insideFence = source.lastIndexOf('并非')
	second.stopAt(insideFence)
	let partial = second.advance()
	while (!partial) partial = second.advance()
	expect(partial.resolveInner(insideFence).name).toBe('CodeText')
	let result = first.advance()
	while (!result) result = first.advance()
	expect(positions(result)).toBe(positions(native.language.parser.parse(new DocInput(doc))))
})

it('reuses a warm segment and reparses an old one after eviction', () => {
	const support = markdown({ base: markdownLanguage })
	const detail = vi.spyOn(support.language.parser, 'parse')
	const text = section.repeat(5000)
	const result = segmentedMarkdown(support).language.parser.parse(new DocInput(Text.of(text.split('\n'))))
	const at = (pos: number) => result.topNode.childAfter(pos)?.name
	const first = at(0), once = detail.mock.calls.length
	expect(once).toBeGreaterThan(0)
	expect(at(0)).toBe(first)
	expect(detail).toHaveBeenCalledTimes(once)
	for (let pos = 100000; pos < text.length; pos += 100000) at(pos)
	const afterVisits = detail.mock.calls.length
	expect(at(0)).toBe(first)
	expect(detail.mock.calls.length).toBeGreaterThan(afterVisits)
})
