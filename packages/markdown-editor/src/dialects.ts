import { Emoji, Subscript, Superscript, type Element, type LeafBlockParser, type MarkdownConfig } from '@lezer/markdown'

export const dialectTags: Record<string, string> = { Highlight: 'mark', Subscript: 'sub', Superscript: 'sup' }
const highlight = { resolve: 'Highlight', mark: 'HighlightMark' }
export const abbreviation = /^\*\[([^\]\n]+)\]:[ \t]*(\S.*)$/
export const headingAttributes = /[ \t]+\{((?:[#.][\p{L}\p{N}_:-]+)(?:[ \t]+[#.][\p{L}\p{N}_:-]+)*)\}[ \t]*$/u
const definition = /^[ \t]*:[ \t]+/

const definitionList: LeafBlockParser = {
	nextLine() { return false },
	finish(cx, leaf) {
		if (!/\n[ \t]*:[ \t]+/.test(leaf.content)) return false
		const rows = leaf.content.split('\n'), children: Element[] = []
		let pos = leaf.start
		for (let i = 0; i < rows.length; i++) {
			let text = rows[i]
			const mark = definition.exec(text)
			if (mark) {
				while (i + 1 < rows.length && !definition.test(rows[i + 1]) &&
					(/^\s/.test(rows[i + 1]) || !definition.test(rows[i + 2] ?? ''))) text += '\n' + rows[++i]
			}
			const length = mark?.[0].length ?? 0
			const body = cx.parser.parseInline(text.slice(length), pos + length)
			if (mark) body.unshift(cx.elt('DefinitionMark', pos, pos + length))
			children.push(cx.elt(mark ? 'DefinitionDescription' : 'DefinitionTerm', pos, pos + text.length, body))
			pos += text.length + 1
		}
		cx.addLeafElement(leaf, cx.elt('DefinitionList', leaf.start, pos - 1, children))
		return true
	}
}

function directive(text: string) {
	return /^\[toc\]$/i.test(text) ? 'TableOfContents' : abbreviation.test(text) ? 'AbbreviationDefinition' : null
}

const syntax: MarkdownConfig = {
	defineNodes: ['SoftBreak', 'Highlight', 'HighlightMark', 'WikiLink', 'WikiLabel', 'NoteTag',
		...['AbbreviationDefinition', 'TableOfContents', 'DefinitionList', 'DefinitionTerm', 'DefinitionDescription'].map(name => ({ name, block: true })),
		'DefinitionMark'],
	parseInline: [
		{
			name: 'SoftBreak', after: 'HardBreak',
			parse(cx, next, pos) {
				return next === 10 ? cx.addElement(cx.elt('SoftBreak', pos, pos + 1)) : -1
			}
		},
		{
			name: 'Highlight',
			parse(cx, next, pos) {
				if (next !== 61 || cx.char(pos + 1) !== 61 || cx.char(pos - 1) === 61 || cx.char(pos + 2) === 61) return -1
				return cx.addDelimiter(highlight, pos, pos + 2, /\S/.test(cx.slice(pos + 2, pos + 3)), /\S/.test(cx.slice(pos - 1, pos)))
			}
		},
		{
			name: 'WikiLink', before: 'Link',
			parse(cx, next, pos) {
				if (next !== 91 || cx.char(pos + 1) !== 91) return -1
				const match = /^\[\[([^\[\]|\n]+)(?:\|([^\[\]|\n]+))?\]\]/.exec(cx.slice(pos, cx.end))
				if (!match || !match[1].trim()) return -1
				const end = pos + match[0].length
				return cx.addElement(cx.elt('WikiLink', pos, end, [cx.elt('WikiLabel', end - 2 - (match[2] ?? match[1]).length, end - 2)]))
			}
		},
		{
			name: 'NoteTag',
			parse(cx, next, pos) {
				if (next !== 35 || /[\p{L}\p{N}_/#]/u.test(cx.slice(pos - 1, pos))) return -1
				const match = /^#[\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*/u.exec(cx.slice(pos, cx.end))
				return match && /[^#\d/]/.test(match[0]) ? cx.addElement(cx.elt('NoteTag', pos, pos + match[0].length)) : -1
			}
		}
	],
	parseBlock: [
		{
			name: 'DocumentDirective',
			endLeaf(_cx, line) { return (line.next === 42 || line.next === 91) && !!directive(line.text.slice(line.pos).trimEnd()) },
			parse(cx, line) {
				if (line.next !== 42 && line.next !== 91) return false
				const text = line.text.slice(line.pos).trimEnd()
				const name = directive(text)
				if (!name) return false
				const from = cx.lineStart + line.pos
				cx.addElement(cx.elt(name, from, from + text.length))
				cx.nextLine()
				return true
			}
		},
		{ name: 'DefinitionList', after: 'SetextHeading', leaf: () => definitionList }
	]
}

export const dialectParser = [Subscript, Superscript, Emoji, syntax]
