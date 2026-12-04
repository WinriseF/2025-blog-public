import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { EditorView, ViewPlugin } from '@codemirror/view'
import { Facet, type EditorState } from '@codemirror/state'
import type { SyntaxNode } from '@lezer/common'
import { headingAttributes } from './dialects'

export const noteNavigation = Facet.define<{
	open?: (href: string, wiki: boolean) => void
	initialAnchor?: string
}>()

export type Heading = { from: number; level: number; title: string; id: string; explicit: boolean }

export function frontMatterEnd(state: EditorState) {
	if (state.doc.lines < 3 || state.doc.line(1).text !== '---' || !/^[\w.-]+\s*:/.test(state.doc.line(2).text)) return 0
	let end = state.doc.line(1).to
	for (const line of state.doc.iterLines(2)) {
		end += line.length + 1
		if (/^(---|\.\.\.)\s*$/.test(line)) return end
	}
	return 0
}

export function headingParts(node: SyntaxNode, state: EditorState) {
	const marks = node.getChildren('HeaderMark'), setext = node.name.startsWith('Setext')
	const first = state.doc.lineAt(node.from)
	const start = setext ? node.from : marks[0].to + (first.text.slice(marks[0].to - first.from).match(/^[ \t]*/)?.[0].length ?? 0)
	const end = setext ? state.doc.lineAt(marks[0].from).from - 1 : marks[1]?.from ?? node.to
	const text = state.sliceDoc(start, end)
	const suffix = headingAttributes.exec(text)
	const attrs = suffix?.[1].split(/[ \t]+/) ?? []
	const attributes: Record<string, string> = { class: 'md-heading' }
	for (const value of attrs) {
		if (value.startsWith('#')) attributes.id = value.slice(1)
		else attributes.class += ' ' + value.slice(1)
	}
	return { start, end, titleEnd: suffix ? start + suffix.index : end, attributes, underline: setext ? marks[0].from : undefined }
}

// Read the heading's visible label without copying link destinations or formatting delimiters into the outline.
export function headingTitle(node: SyntaxNode, state: EditorState, from: number, to: number): string {
	let pos = from, title = ''
	node.cursor().iterate(part => {
		const { from: start, to: end } = part
		if (start >= to || end <= from) return false
		if (part.name.endsWith('Mark') || ['URL', 'LinkLabel', 'LinkTitle'].includes(part.name)) {
			title += state.sliceDoc(pos, Math.max(pos, start))
			pos = Math.min(to, end)
			return false
		}
	})
	return (title + state.sliceDoc(pos, to)).trim()
}

export function goToHeading(view: EditorView, from: number) {
	view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: 'start' }) })
	view.focus()
}

export function documentNavigation(headings: (state: EditorState) => readonly Heading[]) {
	return ViewPlugin.define(view => {
		let frame = 0
		let pending: string | null = view.state.facet(noteNavigation)[0]?.initialAnchor || null

		function follow(id: string) {
			const heading = headings(view.state).find(item => item.id === id)
			if (heading) goToHeading(view, heading.from)
			return !!heading
		}
		let target = 0
		function seek() {
			frame = 0
			if (!pending || follow(pending)) {
				pending = null
				return
			}
			const { state } = view
			const tree = ensureSyntaxTree(state, target, 8)
			if (tree) {
				if (tree !== syntaxTree(state)) view.dispatch({})
				if (follow(pending) || target === state.doc.length) {
					pending = null
					return
				}
				target = Math.min(state.doc.length, target * 2)
			}
			frame = requestAnimationFrame(seek)
		}
		function navigate(id: string) {
			cancelAnimationFrame(frame)
			pending = id
			target = Math.min(view.state.doc.length, Math.max(view.viewport.to, syntaxTree(view.state).length + 1))
			frame = requestAnimationFrame(seek)
		}
		function onLink(event: MouseEvent) {
			if (event.button !== 0 || !(event.target instanceof Element)) return
			const link = event.target.closest<HTMLElement>('[data-link], [data-wiki], a[href]')
			if (!link || !(event.ctrlKey || event.metaKey || link.hasAttribute('data-open-link'))) return
			const wiki = link.dataset.wiki !== undefined
			const href = link.dataset.wiki ?? link.dataset.link ?? link.getAttribute('href')
			if (!href) return
			event.preventDefault()
			event.stopPropagation()
			if (event.type === 'mousedown') return
			pending = null
			if (href.startsWith('#')) {
				let id: string
				try { id = decodeURIComponent(href.slice(1)) } catch { return }
				if (!id) goToHeading(view, 0)
				else if (!follow(id)) navigate(id)
			} else if (wiki || (!/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href) && /\.(?:md|markdown|mdown|mdx|txt)(?:[?#]|$)/i.test(href))) {
				view.state.facet(noteNavigation)[0]?.open?.(href, wiki)
			} else {
				const url = URL.parse(href, location.href)
				if (url && ['http:', 'https:', 'mailto:'].includes(url.protocol)) window.open(url.href, '_blank', 'noopener')
			}
		}
		// Capture before an editable image or table handles the same click.
		view.dom.addEventListener('mousedown', onLink, true)
		view.dom.addEventListener('click', onLink, true)
		if (pending) navigate(pending)
		return {
			update({ docChanged, selectionSet }) {
				if (docChanged || selectionSet) pending = null
			},
			destroy() {
				cancelAnimationFrame(frame)
				view.dom.removeEventListener('mousedown', onLink, true)
				view.dom.removeEventListener('click', onLink, true)
			}
		}
	})
}
