import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { EditorView, ViewPlugin } from '@codemirror/view'
import { Facet, type EditorState } from '@codemirror/state'
import type { SyntaxNode, Tree } from '@lezer/common'
import { completeOutlineEnd, visitOutline } from './segmented-parser'
import { abbreviation, headingAttributes } from './dialects'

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
function headingTitle(node: SyntaxNode, state: EditorState, from: number, to: number): string {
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

type Reference = { href: string; title: string | null }
export const referenceId = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase()
// Inline links (including []()) have no reference definition to look up.
export function linkReferenceKey(node: SyntaxNode, state: EditorState) {
	if (node.getChild('URL')) return
	const marks = node.getChildren('LinkMark')
	if (marks.length < 2 || marks.length === 4) return
	const ref = node.getChild('LinkLabel')
	return referenceId(ref && ref.to - ref.from > 2
		? state.sliceDoc(ref.from + 1, ref.to - 1) : state.sliceDoc(marks[0].to, marks[1].from))
}

export const unquoteUrl = (url: string) => url.replace(/^<|>$/g, '').replace(/\\([!-/:-@\[-`{-~])/g, '$1')

export type OutlineEntry = Pick<Heading, 'from' | 'level' | 'title'>

function visitHeadings(state: EditorState, tree: Tree, metadataEnd: number, visit: (entry: OutlineEntry, id?: string) => void, from = 0, to = tree.length) {
	visitOutline(tree, 'headings', metadataEnd, node => {
		if (!/^(ATX|Setext)Heading\d$/.test(node.name)) return
		const { start, titleEnd, attributes } = headingParts(node.node, state)
		visit({ from: start, level: Number(node.name.slice(-1)), title: headingTitle(node.node, state, start, titleEnd) }, attributes.id)
	}, from, to)
}

// Only publish closed segments. The last block of a partial parse can still change shape.
export function loadDocumentOutline(view: EditorView, publish: (batch: OutlineEntry[], done: boolean) => void) {
	const doc = view.state.doc, metadataEnd = frontMatterEnd(view.state)
	let from = 0, target = Math.min(doc.length, 256 * 1024), frame = requestAnimationFrame(step)
	function step() {
		if (view.state.doc !== doc) return
		const tree = ensureSyntaxTree(view.state, target, 6)
		if (tree) {
			const to = Math.min(target, tree.length === doc.length ? doc.length : completeOutlineEnd(tree))
			if (to > from || !doc.length) {
				const batch: OutlineEntry[] = []
				visitHeadings(view.state, tree, metadataEnd, entry => batch.push(entry), from, to)
				from = to
				publish(batch, from === doc.length)
			}
			if (from === doc.length) return
			target = Math.min(doc.length, target + 256 * 1024)
		}
		frame = requestAnimationFrame(step)
	}
	return () => cancelAnimationFrame(frame)
}

function collectHeadings(state: EditorState, tree: Tree, metadataEnd: number) {
	const headings: Heading[] = []
	const explicit = new Set<string>()
	visitHeadings(state, tree, metadataEnd, (entry, authoredId) => {
		const id = authoredId ?? entry.title.toLowerCase().replace(/[^\p{L}\p{N}_\s-]/gu, '').trim().replace(/\s+/g, '-')
		if (authoredId) explicit.add(id)
		headings.push({ ...entry, id, explicit: !!authoredId })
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
	return headings
}

export function documentIndex(state: EditorState, tree: Tree) {
	const links: Record<string, Reference> = Object.create(null)
	const abbreviations: Record<string, string> = Object.create(null)
	const contents: number[] = []
	const metadataEnd = frontMatterEnd(state)
	visitOutline(tree, 'definitions', metadataEnd, node => {
		if (node.name === 'TableOfContents') {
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
	})
	const names = Object.keys(abbreviations).sort((a, b) => b.length - a.length)
	const alternatives = names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
	const pattern = alternatives ? new RegExp('(?<![\\p{L}\\p{N}_])(?:' + alternatives + ')(?![\\p{L}\\p{N}_])', 'gu') : null
	let headings: Heading[] | undefined, headingsKey: string | undefined
	return {
		links, abbreviations, pattern, contents,
		get headings() { return headings ??= collectHeadings(state, tree, metadataEnd) },
		linksKey: JSON.stringify(links),
		abbreviationsKey: JSON.stringify(abbreviations),
		get headingsKey() { return headingsKey ??= JSON.stringify(this.headings) }
	}
}

export function goToHeading(view: EditorView, from: number, focus = true) {
	view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: 'start' }) })
	if (focus) view.focus()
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
			if (!link) return
			const wiki = link.dataset.wiki !== undefined
			const href = link.dataset.wiki ?? link.dataset.link ?? link.getAttribute('href')
			if (!href) return
			const plainAnchor = href.startsWith('#') && !event.shiftKey && !event.altKey
			if (!plainAnchor && !event.ctrlKey && !event.metaKey && !link.hasAttribute('data-open-link')) return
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

export type { EditorView } from '@codemirror/view'
