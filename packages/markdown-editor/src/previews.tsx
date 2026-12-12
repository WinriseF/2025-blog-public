import type { Text } from '@codemirror/state'
import { Decoration } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { InlineHtml, sanitizeMarkdownHtml } from './safe-html'
import type { ReactNode } from 'react'
import { selectPreview } from './projection'
import { groupDetails, htmlAlignment } from './details'
import { linkInfo } from './markdown'
import type { Display, MarkdownFeature, NodeRule } from './projection'
import { ReactWidget } from './widget'
import { mathParser, formulaRule } from './formula'

export function preview(
	node: Pick<SyntaxNode, 'from' | 'to'>,
	d: Display,
	render: () => ReactNode,
	options: {
		block?: boolean
		className?: string
		selection?: [number, number]
		rawOnFocus?: boolean
		key?: string
	} = {}
) {
	const { block = true, selection = [0, 0] } = options
	const open = d.active(node)
	if (open && options.rawOnFocus) return
	const length = node.to - node.from
	const widget = new ReactWidget(
		(block ? 'md-object' : 'md-image') + ' ' + (options.className ?? '') + (open ? ' md-open' : ''),
		options.key ?? d.text(node),
		render,
		block,
		(view, dom) => {
			const from = view.posAtDOM(dom) - (open ? length : 0)
			selectPreview(view, from + selection[0], from + selection[1])
		}
	)
	if (open) d.marks.push(Decoration.widget({ widget, block, side: 1 }).range(node.to))
	else
		d.add(
			node.from,
			node.to,
			Decoration.replace({ widget, block, inclusiveStart: block && node.from > 0, inclusiveEnd: block && node.to < d.state.doc.length })
		)
}

type Renderers = {
	image: (url: string, alt: string) => ReactNode
	math: (tex: string) => ReactNode
	markdown: (source: string) => ReactNode
}
export function renderedMarkdown(render: Renderers): MarkdownFeature {
	// Virtual scrolling replaces widgets. Keep disclosure state with its immutable
	// source document, without retaining old documents or ordinary HTML blocks.
	const disclosures = new WeakMap<Text, Map<number, ReactNode>>()
	const article: NodeRule = (node, d, to) => {
		const range = { from: node.from, to }
		const raw = d.text(range)
		const refs = Object.entries(d.links)
			.map(([id, ref]) => '[' + id + ']: <' + ref.href + '>')
			.join('\n')
		const doc = d.state.doc
		let content: ReactNode
		function renderBlock() {
			const source = raw + (refs ? '\n\n' + refs : '')
			if (!/<details[\s>]/i.test(raw)) return content ??= render.markdown(source)
			let blocks = disclosures.get(doc)
			if (!blocks) disclosures.set(doc, blocks = new Map())
			if (!blocks.has(range.from)) blocks.set(range.from, render.markdown(source))
			return blocks.get(range.from)
		}
		preview(range, d, renderBlock, { rawOnFocus: true, key: raw + '\n' + refs })
		return false
	}
	return {
		parser: mathParser,
		extensions: [htmlAlignment],
		groupCandidate: 'HTMLBlock',
		groupBlocks: groupDetails,
		rules: {
			HTMLTag(node, d) {
				const raw = d.text(node)
				if (raw.startsWith('</')) {
					if (!d.active(node)) d.add(node.from, node.to)
					return false
				}
				const template = document.createElement('template')
				template.innerHTML = sanitizeMarkdownHtml(raw)
				const el = template.content.firstElementChild
				if (!el) {
					if (!d.active(node)) d.add(node.from, node.to)
					return false
				}
				const tag = el.localName
				if (/^(?:br|img|wbr|input)$/.test(tag)) {
					preview(node, d, () => <InlineHtml html={el.outerHTML} />, { block: false, rawOnFocus: true })
					return false
				}
				// Keep the text in CodeMirror so native hit testing and selection use its source offsets.
				if (!d.active(node)) d.add(node.from, node.to)
				const name = /^<([\w:-]+)/.exec(raw)?.[1]?.toLowerCase()
				let depth = 1
				for (let end = node.nextSibling; end; end = end.nextSibling) {
					if (end.name !== 'HTMLTag') continue
					const match = /^<(\/?)([\w:-]+)/.exec(d.text(end))
					if (!match || match[2].toLowerCase() !== name) continue
					depth += match[1] ? -1 : 1
					if (!depth) {
						const attributes = Object.fromEntries(Array.from(el.attributes, a => [a.name === 'href' ? 'data-link' : a.name, a.value]))
						d.add(node.to, end.from, Decoration.mark({ tagName: tag, attributes }))
						break
					}
				}
				return false
			},
			HorizontalRule: article,
			HTMLBlock: article,
			CommentBlock: article,
			Image(node, d) {
				const link = linkInfo(node, d)
				if (!link || link.href === undefined) return
				const url = link.href,
					raw = d.text(node)
				const parent = node.parent
				const outer = parent?.name === 'Link' ? linkInfo(parent, d) : undefined
				const item = parent && outer?.from === node.from && outer.to === node.to ? parent : node
				const paragraph = item.parent
				const linked = outer?.href
				preview(node, d, () => {
					const image = render.image(url, link.label)
					return linked ? <a data-link={linked}>{image}</a> : image
				}, {
					block: false,
					className: paragraph?.name === 'Paragraph' && paragraph.from === item.from && paragraph.to === item.to ? 'md-image-standalone' : '',
					selection: [link.from - node.from, link.to - node.from],
					key: raw + '\n' + url + '\n' + (linked ?? '')
				})
				return false
			},
			DisplayMath: formulaRule(render.math)
		}
	}
}
