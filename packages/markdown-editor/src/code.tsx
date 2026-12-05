import { Decoration, ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'
import type { Range } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import type { SyntaxNode } from '@lezer/common'
import type { ReactNode } from 'react'
import { Copy } from 'lucide-react'
import type { MarkdownFeature, NodeRule } from './projection'
import { preview } from './previews'
import { ReactWidget, type WidgetContext } from './widget'
import { inputRange, setInputRange, useModeField } from './editing-mode'
import { blockEdits } from './block-edit'

export type HighlightToken = { from: number; to: number; style: string }
type Highlight = (code: string, language: string) => Promise<readonly HighlightToken[]>
type Options = { copy: (text: string) => void; highlight?: Highlight; fences?: Record<string, (code: string) => ReactNode> }

const languageName = (value: string) => value.trim().split(/\s/, 1)[0]

function CodeTools({ language, languageOffset, code, copy, dom, view, readOnly }: WidgetContext & { language?: string; languageOffset: number; code: string; copy: Options['copy'] }) {
	const languageStart = () => view.posAtDOM(dom) + languageOffset
	useModeField(view, dom, {
		read(input) {
			if (!(input instanceof HTMLInputElement)) return null
			const from = languageStart()
			const leading = input.value.length - input.value.trimStart().length
			const length = languageName(input.value).length
			return inputRange(input, pos => from + Math.min(length, Math.max(0, pos - leading)))
		},
		restore(range) {
			const input = dom.querySelector('input'), from = languageStart()
			if (!input || range.from < from || range.to > from + input.value.length) return false
			input.focus({ preventScroll: true })
			setInputRange(input, range.anchor - from, range.head - from)
			return true
		}
	})
	return (
		<>
			<button type='button' className='code-block-copy-btn' aria-label='复制代码' onClick={() => copy(code)}>
				<Copy size={16} />
			</button>
			{language !== undefined && (
				<input
					key={language}
					ref={input => {
						if (!input) return
						const pending = view.state.facet(blockEdits).resume(languageStart(), language)
						if (pending !== undefined) { input.value = pending; input.focus() }
					}}
					aria-label='代码块语言'
					className='md-code-language'
					placeholder='语言'
					size={language.length || 3}
					defaultValue={language}
					readOnly={readOnly}
					spellCheck={false}
					onFocus={e => {
						const input = e.currentTarget
						input.select()
						const at = languageStart()
						const backticks = view.state.sliceDoc(view.state.doc.lineAt(at).from, at).includes('`')
						const readName = () => {
							const name = languageName(input.value)
							return backticks && name.includes('`') ? null : name
						}
						view.state.facet(blockEdits).begin(input, at, language, from => {
							const name = readName()
							if (name === null) {
								input.setCustomValidity('语言名称不能包含反引号')
								input.reportValidity()
								return false
							}
							if (name === language) return true
							if (view.state.readOnly || view.state.sliceDoc(from, from + language.length) !== language) return false
							view.dispatch({ changes: { from, to: from + language.length, insert: name }, userEvent: 'input.block' })
							return true
						}, readName)
					}}
					onInput={e => { e.currentTarget.setCustomValidity(''); view.state.facet(blockEdits).dirty(e.currentTarget.value !== language) }}
					onCompositionStart={e => view.state.facet(blockEdits).composition(e.currentTarget, true)}
					onCompositionEnd={e => view.state.facet(blockEdits).composition(e.currentTarget, false)}
					onBlur={e => view.state.facet(blockEdits).blur(e.currentTarget)}
					onKeyDown={e => {
						if (e.nativeEvent.isComposing) return
						if (e.key === 'Escape') e.currentTarget.value = language
						if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur()
					}}
				/>
			)}
		</>
	)
}

export function codeBlocks(options: Options): MarkdownFeature {
	const rule: NodeRule = (node, d) => {
		const parts = node.getChildren('CodeText'),
			code = parts.map(p => d.text(p)).join('')
		const info = node.getChild('CodeInfo'),
			fences = node.getChildren('CodeMark')
		const language = info ? d.text(info).split(/\s/, 1)[0] : fences.length ? '' : undefined
		const renderer = language && options.fences?.[language.toLowerCase()]
		const first = d.state.doc.lineAt(node.from)
		if (fences.length && node.to <= first.to) return false
		if (renderer && !d.active(node)) {
			const start = Math.min(first.to + 1, node.to) - node.from
			preview(node, d, () => renderer(code), { selection: [start, start] })
		} else {
			d.wrap(node, 'div', 4, 'code-block-wrapper')
			d.wrap(node, 'pre', 2, 'shiki shiki-themes one-light github-dark')
			d.wrap(node, 'code', 1)
			if (language !== undefined && d.active(node)) d.line(first.from, 'md-code-active')
			const firstCode = first.number + Number(fences.length > 0)
			const lastCode = d.state.doc.lineAt(node.to).number - Number(fences.length > 1)
			if (firstCode <= lastCode) {
				d.line(d.state.doc.line(firstCode).from, 'md-code-first')
				d.line(d.state.doc.line(lastCode).from, 'md-code-last')
			}
			for (const mark of fences) {
				const line = d.state.doc.lineAt(mark.from)
				d.line(line.from, 'md-closed-fence')
				d.add(mark.from, line.to)
			}
			const languageOffset = info ? info.from - first.to : 0
			const widget = new ReactWidget('md-code-tools', d.text(node), ctx => <CodeTools {...ctx} language={language} languageOffset={languageOffset} code={code} copy={options.copy} />)
			d.marks.push(Decoration.widget({ widget, side: 1 }).range(first.to))
			if (renderer) {
				const diagram = new ReactWidget('md-object', code, () => renderer(code), true)
				d.marks.push(Decoration.widget({ widget: diagram, block: true, side: 1 }).range(node.to))
			}
			// Indented code uses Markdown indentation as its delimiter.
			if (!fences.length)
				for (const part of parts) {
					const line = d.state.doc.lineAt(part.from)
					if (!line.text.slice(0, part.from - line.from).trim()) d.add(line.from, part.from)
				}
		}
		for (const mark of node.getChildren('QuoteMark')) d.add(mark.from, mark.to + Number(d.state.sliceDoc(mark.to, mark.to + 1) === ' '))
		return false
	}
	return { rules: { FencedCode: rule, CodeBlock: rule }, extensions: options.highlight ? colors(options.highlight, options.fences) : [] }
}

function highlightRanges(parts: SyntaxNode[], spans: readonly HighlightToken[]) {
	const ranges: Range<Decoration>[] = []
	let offset = 0,
		index = 0
	for (const part of parts) {
		const end = offset + part.to - part.from
		while (index < spans.length && spans[index].to <= offset) index++
		for (let i = index; i < spans.length && spans[i].from < end; i++) {
			const span = spans[i],
				from = Math.max(offset, span.from),
				to = Math.min(end, span.to)
			if (from < to)
				ranges.push(Decoration.mark({ class: 'md-highlight', attributes: { style: span.style } }).range(part.from + from - offset, part.from + to - offset))
		}
		offset = end
	}
	return ranges
}

// Cache tokenization by visible fence content. Map token offsets back through parsed CodeText segments (including quoted code).
function colors(highlight: Highlight, fences: Options['fences']) {
	return ViewPlugin.fromClass(
		class {
			ranges = Decoration.none
			cache = new Map<string, Promise<readonly HighlightToken[]>>()
			generation = 0
			constructor(view: EditorView) {
				this.paint(view)
			}
			update(u: ViewUpdate) {
				if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
					this.ranges = this.ranges.map(u.changes)
					this.paint(u.view)
				}
			}
			destroy() {
				this.generation++
			}
			async paint(view: EditorView) {
				const { state, viewport } = view,
					generation = ++this.generation
				const tree = syntaxTree(state)
				if (tree.length < viewport.to) return
				const live = new Map<string, Promise<readonly HighlightToken[]>>()
				const pending: Promise<Range<Decoration>[]>[] = []
				tree.iterate({
					...viewport,
					enter: n => {
						if (n.name !== 'FencedCode') return
						const node = n.node,
							info = node.getChild('CodeInfo')
						const language = info && state.sliceDoc(info.from, info.to).split(/\s/, 1)[0]
						if (!language || fences?.[language.toLowerCase()]) return false
						const parts = node.getChildren('CodeText'),
							code = parts.map(p => state.sliceDoc(p.from, p.to)).join('')
						const key = language + '\n' + code
						const tokens = live.get(key) ?? this.cache.get(key) ?? highlight(code, language).catch(() => [])
						live.set(key, tokens)
						pending.push(tokens.then(spans => highlightRanges(parts, spans)))
						return false
					}
				})
				this.cache = live
				const result = await Promise.all(pending)
				if (generation !== this.generation) return
				const ranges = result.flat()
				if (!this.ranges.size && !ranges.length) return
				this.ranges = Decoration.set(ranges, true)
				view.dispatch({})
			}
		},
		{ decorations: plugin => plugin.ranges }
	)
}
