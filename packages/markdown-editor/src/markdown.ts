import { ParseContext } from '@codemirror/language'
import type { MarkdownConfig } from '@lezer/markdown'
import { Decoration, type EditorView, WidgetType } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import type { Display, MarkdownFeature, NodeRule } from './projection'
import { prefix, selectPreview } from './projection'
import { alertParser, blockquote } from './blockquote'
import emojis from 'markdown-it-emoji/lib/data/full.mjs'
import { dialectParser, dialectTags } from './dialects'
import { frontMatterEnd, headingParts, referenceId, unquoteUrl } from './outline'
import { tableOfContents } from './contents'
import { ReactWidget } from './widget'

const syntax = Decoration.mark({ class: 'md-syntax' })
const softBreak = Decoration.replace({ widget: new class extends WidgetType {
	toDOM() {
		const space = document.createElement('span')
		space.textContent = ' '
		return space
	}
}() })

class OpenLink extends WidgetType {
	constructor(readonly target: string, readonly wiki: boolean) { super() }
	eq(other: OpenLink) { return this.target === other.target && this.wiki === other.wiki }
	toDOM() {
		const button = document.createElement('button')
		button.type = 'button'
		button.dataset.openLink = ''
		button.dataset[this.wiki ? 'wiki' : 'link'] = this.target
		button.setAttribute('aria-label', '打开链接')
		button.textContent = '↗'
		return button
	}
}

function inline(node: SyntaxNode, d: Display, from: number, to: number, tagName: string, href?: string, attributes?: Record<string, string>) {
	const active = d.active(node)
	const edge = active ? syntax : undefined
	const target = href || attributes?.['data-wiki']
	if (active && target) d.marks.push(Decoration.widget({ widget: new OpenLink(target, !href), side: 1 }).range(node.to))
	d.add(node.from, from, edge)
	d.add(to, node.to, edge)
	d.add(from, to, Decoration.mark({ tagName, attributes: href ? { 'data-link': href } : attributes }))
}

const paired =
	(tag: string): NodeRule =>
	(node, d) => {
		let from = node.firstChild!.to,
			to = node.lastChild!.from
		if (tag === 'code') {
			const raw = d.state.sliceDoc(from, to)
			if (/^ [\s\S]* $/.test(raw) && raw.trim()) {
				from++
				to--
			}
		}
		inline(node, d, from, to, tag)
		if (tag === 'code') return false
	}

export function linkInfo(node: SyntaxNode, d: Display) {
	const marks = node.getChildren('LinkMark')
	if (marks.length < 2) return
	const from = marks[0].to,
		to = marks[1].from,
		label = d.state.sliceDoc(from, to)
	const url = node.getChild('URL'),
		ref = node.getChild('LinkLabel')
	const id = ref && ref.to - ref.from > 2 ? d.state.sliceDoc(ref.from + 1, ref.to - 1) : label
	const href = url ? unquoteUrl(d.text(url)) : marks.length === 4 ? '' : d.links[referenceId(id)]?.href
	return { from, to, label, href }
}

class SymbolWidget extends WidgetType {
	constructor(
		readonly value: string,
		readonly kind: 'task' | 'bullet' | 'entity'
	) {
		super()
	}
	eq(other: SymbolWidget) {
		return this.kind === other.kind && this.value === other.value
	}
	toDOM(view: EditorView) {
		if (this.kind === 'task') {
			const box = document.createElement('input')
			box.type = 'checkbox'
			box.checked = /x/i.test(this.value)
			box.setAttribute('aria-label', '切换任务状态')
			box.onmousedown = e => e.preventDefault()
			box.onclick = () => {
				if (view.state.readOnly) return false
				const at = view.posAtDOM(box) + 1
				view.dispatch({ changes: { from: at, to: at + 1, insert: box.checked ? 'x' : ' ' }, userEvent: 'input' })
			}
			return box
		}
		const span = document.createElement('span')
		if (this.kind === 'entity') {
			const decoder = document.createElement('textarea')
			decoder.innerHTML = this.value
			span.textContent = decoder.value
		} else {
			span.className = 'md-bullet'
			span.textContent = this.value
		}
		return span
	}
}

function afterSpace(d: Display, pos: number) {
	const line = d.state.doc.lineAt(pos)
	return pos + (line.text.slice(pos - line.from).match(/^[ \t]*/)?.[0].length ?? 0)
}
const heading: NodeRule = (node, d) => {
	const depth = node.name.slice(-1)
	const { start, end, titleEnd, attributes, underline } = headingParts(node, d.state)
	const first = d.state.doc.lineAt(node.from)
	const titleClass = 'md-title md-title-' + depth
	if (underline !== undefined) d.line(underline, 'md-closed-fence')
	const typingPrefix = underline === undefined && d.head !== null && node.from <= d.head && (d.head < start || (d.head === start && end === start))
	if (!typingPrefix) {
		d.add(node.from, start, prefix)
		d.wrap({ from: node.from, to: end }, 'h' + depth, 1, titleClass + ' ' + attributes.class, attributes.id)
	} else d.line(first.from, titleClass)
	d.add(titleEnd, end, d.active(node) ? syntax : undefined)
	d.add(underline === undefined ? end : end + 1, node.to)
}

function listItem(node: SyntaxNode, d: Display, number?: number) {
	const mark = node.getChild('ListMark')!
	const task = node.getChild('Task')?.getChild('TaskMarker')
	const ordered = number !== undefined
	let depth = 0
	for (let p = node.parent?.parent; p; p = p.parent) if (p.name === 'ListItem') depth++
	d.line(node.from, 'md-item' + (task ? ' md-task' : ordered ? ' md-ordered' : ''), {
		role: 'listitem',
		'aria-level': String(depth + 1),
		style: '--md-list-depth:' + depth
	})
	const line = d.state.doc.lineAt(node.from)
	if (!line.text.slice(0, mark.from - line.from).trim()) d.add(line.from, mark.from, prefix)
	if (task) {
		d.add(mark.from, task.from, prefix)
		d.add(task.from, afterSpace(d, task.to), Decoration.replace({ mdPrefix: true, widget: new SymbolWidget(d.text(task), 'task') }))
	} else {
		d.add(mark.from, afterSpace(d, mark.to), Decoration.replace({ mdPrefix: true, widget: new SymbolWidget(ordered ? number + '.' : '▪', 'bullet') }))
	}
}

const rules: Record<string, NodeRule> = {
	SoftBreak(node, d) {
		let parent = node.parent
		while (parent && parent.name !== 'Paragraph') parent = parent.parent
		if (parent) d.add(node.from, node.to, softBreak)
	},
	FrontMatter(node, d) {
		if (!d.active(node) && !d.searchHit(node)) d.add(node.from, node.to, Decoration.replace({ block: true }))
		return false
	},
	StrongEmphasis: paired('strong'),
	Emphasis: paired('em'),
	Strikethrough: paired('del'),
	InlineCode: paired('code'),
	...Object.fromEntries(Object.entries(dialectTags).map(([name, tag]) => [name, paired(tag)])),
	Emoji(node, d) {
		const name = d.text(node).slice(1, -1)
		if (d.active(node) || !Object.hasOwn(emojis, name)) return
		const value = emojis[name]
		const widget = new ReactWidget('md-emoji', name, () => value, false, (view, dom) => {
			const start = view.posAtDOM(dom) + 1
			selectPreview(view, start, start + name.length)
		})
		d.add(node.from, node.to, Decoration.replace({ widget }))
	},
	WikiLink(node, d) {
		const label = node.getChild('WikiLabel')!
		const target = d.text(node).slice(2, -2).split('|', 1)[0].trim()
		inline(node, d, label.from, label.to, 'a', undefined, { class: 'md-wiki', title: target, 'data-wiki': target })
		return false
	},
	NoteTag(node, d) { d.add(node.from, node.to, Decoration.mark({ class: 'md-note-tag' })) },
	AbbreviationDefinition(node, d) {
		if (!d.active(node)) d.add(node.from, node.to, Decoration.replace({ block: true }))
		return false
	},
	TableOfContents: tableOfContents,
	DefinitionList(node, d) { d.wrap(node, 'dl', 4, 'md-definitions') },
	DefinitionTerm(node, d) { d.wrap(node, 'dt', 3) },
	DefinitionDescription(node, d) { d.wrap(node, 'dd', 3) },
	DefinitionMark(node, d) { d.add(node.from, node.to, d.active(node) ? syntax : prefix) },
	Link(node, d) {
		const link = linkInfo(node, d)
		if (!link) return
		if (link.label.startsWith('^') && node.to === link.to + 1) inline(node, d, link.from + 1, link.to, 'sup')
		else if (link.href !== undefined) inline(node, d, link.from, link.to, 'a', link.href)
	},
	Autolink(node, d) {
		const url = node.getChild('URL')
		if (url) inline(node, d, url.from, url.to, 'a', d.text(url).includes(':') ? d.text(url) : 'mailto:' + d.text(url))
		return false
	},
	URL(node, d) {
		if (!['Link', 'Image', 'LinkReference'].includes(node.parent?.name ?? '')) {
			const text = d.text(node)
			inline(node, d, node.from, node.to, 'a', text.startsWith('www.') ? 'https://' + text : text)
		}
	},
	Escape(node, d) {
		inline(node, d, node.from + 1, node.to, 'span')
	},
	Entity(node, d) {
		if (!d.active(node)) d.add(node.from, node.to, Decoration.replace({ widget: new SymbolWidget(d.text(node), 'entity') }))
	},
	ListItem(item, d) {
		if (item.parent?.name === 'BulletList') listItem(item, d)
	},
	OrderedList(list, d) {
		const items = list.getChildren('ListItem')
		const first = items[0]?.getChild('ListMark')
		if (first) {
			const start = parseInt(d.text(first), 10)
			items.forEach((item, index) => listItem(item, d, start + index))
		}
	},
	Blockquote: blockquote,
	QuoteMark(node, d) {
		d.add(node.from, Math.min(node.to + Number(d.state.sliceDoc(node.to, node.to + 1) === ' '), d.state.doc.length), prefix)
	},
	LinkReference(node, d) {
		const label = node.getChild('LinkLabel')
		if (label && d.text(label).startsWith('[^')) inline(label, d, label.from + 2, label.to - 1, 'sup')
		else if (!d.active(node)) d.add(node.from, node.to, Decoration.replace({ block: true }))
		return false
	}
}
for (const style of ['ATX', 'Setext']) for (let depth = 1; depth <= 6; depth++) rules[style + 'Heading' + depth] = heading

// Use the same closed metadata range as the document outline.
const frontMatter: MarkdownConfig = {
	defineNodes: [{ name: 'FrontMatter', block: true }],
	parseBlock: [{
		name: 'FrontMatter', before: 'HorizontalRule',
		parse(cx, line) {
			if (cx.lineStart !== 0 || line.text !== '---') return false
			const state = ParseContext.get()?.state
			const end = state && frontMatterEnd(state)
			if (!end) return false
			while (cx.lineStart + line.text.length < end && cx.nextLine()) {}
			cx.addElement(cx.elt('FrontMatter', 0, cx.lineStart + line.text.length))
			cx.nextLine()
			return true
		}
	}]
}

export const basicMarkdown: MarkdownFeature = {
	parser: [frontMatter, alertParser, ...dialectParser],
	rules
}
