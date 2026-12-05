'use client'

import { Suspense, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { defaultKeymap, history, historyKeymap, redo, insertNewline } from '@codemirror/commands'
import { deleteMarkupBackward, insertNewlineContinueMarkupCommand, markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { Compartment, EditorState, Prec, type Text } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { basicMarkdown } from './markdown'
import { presentation, type MarkdownFeature } from './projection'
import { portalHost, ReactWidget, type Portal } from './widget'
import { segmentedMarkdown } from './segmented-parser'
import { noteNavigation } from './outline'
import { MarkdownView } from './view'
import { writingKeys } from './writing'
import { fenceEditing } from './code-fence'
import { documentSearch, searchShortcut } from './search'
import { BlockEdits, blockEdits } from './block-edit'

const enter = insertNewlineContinueMarkupCommand({ nonTightLists: false })
const locked = new Compartment()
const readMode = (on: boolean) => [EditorState.readOnly.of(on), EditorView.editable.of(!on)]
const defaults: readonly MarkdownFeature[] = []
export type EditorProps = { edits?: BlockEdits; value: Text; onChange: (value: Text) => void; onCursorLineChange?: (line: number) => void; readOnly?: boolean; className?: string; features?: readonly MarkdownFeature[]; onOpenFile?: (href: string, wiki: boolean) => void; initialAnchor?: string }

export function MarkdownEditor({ edits, value, onChange, onCursorLineChange, readOnly = false, className = '', features = defaults, onOpenFile, initialAnchor }: EditorProps) {
	const host = useRef<HTMLDivElement>(null),
		editor = useRef<EditorView | null>(null)
	const current = useRef({ value, onChange, onCursorLineChange, readOnly, onOpenFile, initialAnchor })
	useLayoutEffect(() => {
		current.current = { value, onChange, onCursorLineChange, readOnly, onOpenFile, initialAnchor }
	}, [value, onChange, onCursorLineChange, readOnly, onOpenFile, initialAnchor])
	const [portals, setPortals] = useState(() => new Map<HTMLElement, Portal>())
	useLayoutEffect(() => {
		const all = [basicMarkdown, ...features]
		const language = markdown({
			base: markdownLanguage,
			addKeymap: false,
			completeHTMLTags: false,
			extensions: [fenceEditing.parser, ...all.flatMap(feature => feature.parser ? [feature.parser] : [])]
		})
		const mac = /Mac|iPhone|iPad/.test(navigator.platform)
		const searchHost = document.createElement('div')
		searchHost.className = 'md-search-host'
		const searchContainer = document.createElement('div')
		searchHost.append(searchContainer)
		document.body.append(searchHost)
		const resize = new ResizeObserver(entries => {
			entries.forEach(ReactWidget.measure)
			view.contentResized()
		})
		const view = new MarkdownView({
			parent: host.current!,
			doc: current.current.value,
			selection: edits?.position === undefined ? undefined : { anchor: Math.min(edits.position, current.current.value.length) },
			extensions: [
				segmentedMarkdown(language),
				EditorView.lineWrapping,
				EditorView.viewportLineCount.of(150),
				blockEdits.of(edits ?? new BlockEdits()),
				documentSearch(searchContainer),
				noteNavigation.of({ initialAnchor: current.current.initialAnchor, open: (href, wiki) => current.current.onOpenFile?.(href, wiki) }),
				locked.of(readMode(current.current.readOnly)),
				EditorView.contentAttributes.of({ 'aria-label': 'Markdown 正文', role: 'textbox', 'aria-multiline': 'true' }),
				portalHost.of((dom, item) => {
					if (item) resize.observe(dom)
					else resize.unobserve(dom)
					setPortals(previous => {
						const next = new Map(previous)
						if (item) next.set(dom, item)
						else next.delete(dom)
						return next
					})
				}),
				// Match the physical modifier state even when the browser reports lowercase z with Shift.
				Prec.highest(EditorView.domEventHandlers({ keydown(event, view) {
					if (event.target !== view.contentDOM || event.isComposing || event.altKey || view.state.readOnly) return false
					const key = event.key.toLowerCase()
					const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
					if (primary && (event.shiftKey ? key === 'z' : !mac && key === 'y')) {
						redo(view)
						return true
					}
					return false
				} })),
				writingKeys,
				presentation(all),
				fenceEditing.extensions,
				all.flatMap(f => (f.extensions ? [f.extensions] : [])),
				history(),
				keymap.of([
					{ key: 'Enter', run: enter },
					{ key: 'Enter', run: insertNewline },
					{ key: 'Shift-Enter', run: insertNewline },
					{ key: 'Backspace', run: deleteMarkupBackward },
					...defaultKeymap,
					...historyKeymap
				]),
				EditorView.updateListener.of(update => {
					update.state.facet(blockEdits).update(update)
					if (update.docChanged) current.current.onChange(update.state.doc)
					if (update.docChanged || update.selectionSet)
						current.current.onCursorLineChange?.(update.state.doc.lineAt(update.state.selection.main.head).number)
				})
			]
		})
		current.current.onCursorLineChange?.(view.state.doc.lineAt(view.state.selection.main.head).number)
		resize.observe(view.contentDOM)
		editor.current = view
		if (edits?.position !== undefined) view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head) })
		const find = (event: KeyboardEvent) => searchShortcut(view, event, searchContainer)
		window.addEventListener('keydown', find)
		return () => {
			void view.state.facet(blockEdits).flush()
			editor.current = null
			resize.disconnect()
			view.destroy()
			window.removeEventListener('keydown', find)
			searchHost.remove()
		}
	}, [features, edits])
	// Portal commits can change a block after CodeMirror has already measured this frame.
	useLayoutEffect(() => {
		editor.current?.contentResized()
	}, [portals])
	useLayoutEffect(() => {
		const view = editor.current
		if (view && !value.eq(view.state.doc)) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } })
	}, [value])
	useLayoutEffect(() => {
		const view = editor.current
		if (view && view.state.readOnly !== readOnly) view.dispatch({ effects: locked.reconfigure(readMode(readOnly)) })
	}, [readOnly])
	return (
		<div ref={host} className={'md-live ' + className}>
			{Array.from(portals, ([dom, { view, render, id }]) => createPortal(<Suspense fallback={null}>{render({ dom, view, readOnly })}</Suspense>, dom, id))}
		</div>
	)
}
