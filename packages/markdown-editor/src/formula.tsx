import { Suspense, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ParseContext } from '@codemirror/language'
import { Decoration, EditorView } from '@codemirror/view'
import type { MarkdownConfig } from '@lezer/markdown'
import { isFenceDraft } from './code-fence'
import { leaveBlock } from './writing'
import { inputRange, setInputRange, useModeField } from './editing-mode'
import { blockEdits, patchBlock } from './block-edit'
import type { NodeRule } from './projection'
import { ReactWidget, type WidgetContext } from './widget'

// Keep math lines opaque to Markdown, including blank lines and TeX list-like syntax.
export const mathParser: MarkdownConfig = {
	defineNodes: [{ name: 'DisplayMath', block: true }, { name: 'MathDraft', block: true }, 'MathLine'],
	parseBlock: [
		{
			name: 'DisplayMath',
			endLeaf(_cx, line) {
				return line.text.slice(line.pos).trimEnd() === '$$'
			},
			parse(cx, line) {
				if (line.text.slice(line.pos).trimEnd() !== '$$') return false
				const from = cx.lineStart + line.pos,
					nested = cx.depth > 1
				if (isFenceDraft(from)) return false
				let end = cx.lineStart + line.text.length
				// Math requires a closing delimiter. An unmatched opening line is
				// editable text, not a block extending to the end of the article.
				const doc = ParseContext.get()?.state.doc
				if (doc) {
					const quotes = line.text.slice(0, line.basePos).match(/>/g)?.length ?? 0
					const lines = doc.iterLines(doc.lineAt(from).number)
					lines.next() // Skip the opening line, including when it is the last line.
					let closed = false
					for (let next = lines.next(); !next.done; next = lines.next()) {
						const prefix = /^(?:[ \t]*>[ \t]*)*/.exec(next.value)![0]
						if (nested && next.value.trim() && ((prefix.match(/>/g)?.length ?? 0) < quotes || !quotes && !/^\s/.test(next.value))) break
						if ((prefix.match(/>/g)?.length ?? 0) === quotes && next.value.slice(prefix.length).trim() === '$$') {
							closed = true
							break
						}
					}
					if (!closed) {
						cx.addElement(cx.elt('MathDraft', from, end))
						cx.nextLine()
						return true
					}
				}
				const body = []
				while (cx.nextLine()) {
					if (nested && !line.basePos && line.text.trim()) break
					end = cx.lineStart + line.text.length
					if (line.text.slice(line.pos).trimEnd() === '$$') {
						cx.addElement(cx.elt('DisplayMath', from, end, body))
						cx.nextLine()
						return true
					}
					body.push(cx.elt('MathLine', cx.lineStart + line.basePos, end))
				}
				cx.addElement(cx.elt('MathDraft', from, end))
				return true
			}
		}
	]
}

type Frame = { raw: string; text: string; prefixes: string[]; continuation: string; bodyStart: number; bodyEnd: number; texOffset(relative: number): number }
type Props = WidgetContext & { frame: Frame; auto: boolean; hit?: [number, number]; render: (tex: string) => ReactNode }

// Textareas expose source offsets. Measure the edge line using the same wrapping width and font.
function atVisualEdge(input: HTMLTextAreaElement, down: boolean) {
	const pos = input.selectionStart, value = input.value
	const start = down ? value.lastIndexOf('\n') + 1 : 0
	const firstBreak = value.indexOf('\n')
	const end = down || firstBreak < 0 ? value.length : firstBreak
	if (pos < start || pos > end) return false
	const edge = down ? end : start
	if (pos === edge || input.wrap === 'off') return true
	const style = getComputedStyle(input), mirror = document.createElement('div')
	Object.assign(mirror.style, {
		position: 'fixed', visibility: 'hidden', pointerEvents: 'none', top: '0', left: '0', padding: '0', border: '0',
		width: (input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) + 'px',
		font: style.font, lineHeight: style.lineHeight, letterSpacing: style.letterSpacing, tabSize: style.tabSize,
		whiteSpace: 'pre-wrap', overflowWrap: style.overflowWrap, wordBreak: style.wordBreak, direction: style.direction
	})
	const text = document.createTextNode(value.slice(start, end) + '\u200b')
	mirror.append(text)
	document.body.append(mirror)
	const range = document.createRange()
	const row = (offset: number) => {
		range.setStart(text, offset - start)
		range.setEnd(text, offset - start + 1)
		return range.getBoundingClientRect().top
	}
	const onEdge = row(pos) === row(edge)
	mirror.remove()
	return onEdge
}

function FormulaBlock({ view, dom, readOnly, frame, auto, hit, render }: Props) {
	const [editing, setEditing] = useState(auto)
	const [value, setValue] = useState(frame.text)
	const input = useRef<HTMLTextAreaElement>(null)
	const edits = view.state.facet(blockEdits)
	useLayoutEffect(() => {
		const pending = edits.resume(view.posAtDOM(dom), frame.raw)
		if (pending !== undefined) { setValue(pending); setEditing(true) }
	}, [view, dom, edits, frame.raw])
	const entry = useRef<1 | -1>(1)
	useLayoutEffect(() => {
		const open = (event: Event) => {
			if (readOnly) return
			entry.current = (event as CustomEvent<1 | -1>).detail
			setValue(frame.text)
			setEditing(true)
		}
		dom.addEventListener('md-enter-formula', open)
		return () => dom.removeEventListener('md-enter-formula', open)
	}, [dom, frame.text, readOnly])
	const invalid = (value: string) => value.split('\n').some(line => line.trim() === '$$')
	const encode = (value: string) => value.split('\n').map((line, i) => (frame.prefixes[i] ?? frame.continuation) + line).join('\n')
	const modeRange = useRef<[number, number] | null>(null)
	useModeField(view, dom, {
		read(target) {
			const el = input.current
			if (!el || el !== target) return null
			const start = view.posAtDOM(dom) + frame.bodyStart
			return inputRange(el, pos => start + encode(el.value.slice(0, pos)).length)
		},
		restore(range) {
			const block = view.posAtDOM(dom), start = block + frame.bodyStart
			const end = start + encode(frame.text).length
			if (range.from < block || range.to > block + frame.raw.length) return false
			if (!range.empty && (range.from < start || range.to > end)) return false
			modeRange.current = [frame.texOffset(range.anchor - block), frame.texOffset(range.head - block)]
			setEditing(true)
			return true
		}
	})
	useLayoutEffect(() => {
		const el = input.current
		if (!editing || !el) return
		el.focus({ preventScroll: true })
		const origin = view.posAtDOM(dom)
		const caret = entry.current === 1 ? 0 : el.value.length
		const [anchor, head] = modeRange.current ?? hit ?? [caret, caret]
		setInputRange(el, anchor, head)
		modeRange.current = null
		const accepted = edits.begin(el, origin, frame.raw, start => {
			if (invalid(el.value)) {
				el.setCustomValidity('公式正文中不能单独使用一行 $$')
				if (el.isConnected) { el.reportValidity(); el.focus() }
				else view.dispatch({ effects: EditorView.scrollIntoView(start, { y: 'center' }) })
				return false
			}
			if (el.value !== frame.text && !patchBlock(view, start, frame.raw, {
				from: frame.bodyStart, to: frame.bodyEnd, insert: encode(el.value) + '\n'
			})) return false
			setEditing(false)
			return true
		}, () => {
			if (invalid(el.value)) return null
			if (el.value === frame.text) return frame.raw
			return frame.raw.slice(0, frame.bodyStart) + encode(el.value) + '\n' + frame.raw.slice(frame.bodyEnd)
		})
		if (!accepted) setEditing(false)
		else edits.dirty(el.value !== frame.text)
		return () => edits.blur(el)
	}, [editing, edits, frame.raw, view, dom])
	const finish = (dir: 1 | -1 = 1) => {
		const start = view.posAtDOM(dom)
		const before = view.state.doc.length
		if (edits.flush() === true) leaveBlock(view, dir === 1 ? start + frame.raw.length + view.state.doc.length - before : start, dir)
	}
	const unwrap = (empty = false) => {
		const el = input.current
		if (!el || readOnly) return
		const insert = empty ? '' : encode(el.value).slice((frame.prefixes[0] ?? frame.continuation).length)
		edits.cancel(el)
		patchBlock(view, view.posAtDOM(dom), frame.raw, { from: 0, to: frame.raw.length, insert }, insert.length)
		view.focus()
	}
	return editing ? <div className="md-formula-editor">
		<textarea ref={input} aria-label="公式正文" value={value} spellCheck={false} rows={Math.max(2, Math.min(12, value.split('\n').length))}
			onChange={e => { e.target.setCustomValidity(''); setValue(e.target.value); edits.dirty(e.target.value !== frame.text) }}
			onCompositionStart={e => edits.composition(e.currentTarget, true)} onCompositionEnd={e => edits.composition(e.currentTarget, false)}
			onBlur={e => edits.blur(e.currentTarget)}
			onKeyDown={e => {
				if (e.nativeEvent.isComposing) return
				if (e.key === 'Escape') {
					e.preventDefault(); edits.cancel(e.currentTarget); setValue(frame.text); setEditing(false); view.focus()
				} else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
					e.preventDefault(); finish()
				} else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey &&
					e.currentTarget.selectionStart === e.currentTarget.selectionEnd && atVisualEdge(e.currentTarget, e.key === 'ArrowDown')) {
					e.preventDefault(); finish(e.key === 'ArrowDown' ? 1 : -1)
				} else if (!value && (e.key === 'Backspace' || e.key === 'Delete')) {
					e.preventDefault(); unwrap(true)
				}
			}} />
		<Suspense>{render(value)}</Suspense>
		<button type="button" onMouseDown={e => e.preventDefault()} onClick={() => unwrap()}>解除公式格式</button>
	</div> : <button type="button" className="md-formula-preview" aria-label="编辑公式" disabled={readOnly}
		onClick={() => { setValue(frame.text); setEditing(true) }}>
		{hit ? <code>{frame.text.slice(0, hit[0])}<mark>{frame.text.slice(...hit) || '$$'}</mark>{frame.text.slice(hit[1])}</code> :
			frame.text.trim() ? <Suspense fallback={frame.text}>{render(frame.text)}</Suspense> : '输入公式'}
	</button>
}

export function formulaRule(render: Props['render']): NodeRule {
	return (node, d) => {
		const doc = d.state.doc, first = doc.lineAt(node.from), close = doc.lineAt(node.to)
		const lines = node.getChildren('MathLine')
		const frame: Frame = {
			raw: d.text(node), text: lines.map(line => d.text(line)).join('\n'),
			prefixes: lines.map(line => d.state.sliceDoc(doc.lineAt(line.from).from, line.from)),
			continuation: close.text.slice(0, close.text.indexOf('$$')),
			bodyStart: first.to + 1 - node.from, bodyEnd: close.from - node.from, texOffset
		}
		const sourceHit = d.searchHit(node)
		// Translate source positions past the opening fence and any quote/list prefixes.
		function texOffset(relative: number) {
			const pos = node.from + relative
			let offset = 0
			for (const line of lines) {
				if (pos <= line.to) return offset + Math.max(0, pos - line.from)
				offset += line.to - line.from + 1
			}
			return frame.text.length
		}
		const hit: [number, number] | undefined = sourceHit && [texOffset(sourceHit[0]), texOffset(sourceHit[1])]
		const auto = !frame.text && d.head !== null && d.head > first.to && d.head < close.from && !hit
		const widget = new ReactWidget('md-object md-math', JSON.stringify([frame.raw, hit, auto]), ctx =>
			<FormulaBlock key={frame.raw} {...ctx} frame={frame} auto={auto} hit={hit} render={render} />, true)
		d.add(node.from, node.to, Decoration.replace({ widget, block: true, mdObject: true }))
		return false
	}
}
