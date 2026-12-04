import { Facet } from '@codemirror/state'
import { WidgetType, type EditorView } from '@codemirror/view'
import type { ReactNode } from 'react'

export type WidgetContext = { view: EditorView; dom: HTMLElement; readOnly: boolean }
type Render = (context: WidgetContext) => ReactNode
export type Portal = { view: EditorView; render: Render; id: number }
type Host = (dom: HTMLElement, portal?: Portal) => void
export const portalHost = Facet.define<Host>()
const onSummary = (event: MouseEvent) => event.target instanceof Element && !!event.target.closest('summary')
const mounts = new WeakMap<Element, { host: Host; widget: ReactWidget; id: number }>()
let nextId = 0

export class ReactWidget extends WidgetType {
	private height = -1
	get estimatedHeight() {
		return this.height
	}
	rememberHeight(height: number) { this.height = height }
	static measure(entry: ResizeObserverEntry) {
		const widget = mounts.get(entry.target)?.widget
		if (widget?.block && entry.target.hasChildNodes()) widget.height = entry.borderBoxSize[0].blockSize
	}
	constructor(
		readonly style: string,
		readonly key: string,
		readonly render: Render,
		readonly block = false,
		readonly pick?: (view: EditorView, dom: HTMLElement) => void
	) {
		super()
	}
	eq(other: ReactWidget) {
		return this.style === other.style && this.key === other.key
	}
	toDOM(view: EditorView) {
		const dom = document.createElement(this.block ? 'div' : 'span')
		this.updateDOM(dom, view)
		return dom
	}
	updateDOM(dom: HTMLElement, view: EditorView) {
		if ((dom.tagName === 'DIV') !== this.block) return false
		dom.className = this.style
		dom.onmousedown = this.pick
			? event => {
					if (!onSummary(event)) event.preventDefault()
				}
			: null
		dom.onclick = this.pick
			? event => {
					if (!onSummary(event)) this.pick!(view, dom)
				}
			: null
		const host = view.state.facet(portalHost)[0]
		const id = mounts.get(dom)?.id ?? ++nextId
		mounts.set(dom, { host, widget: this, id })
		if (this.height > 0) dom.style.setProperty('--md-widget-height', this.height + 'px')
		else dom.style.removeProperty('--md-widget-height')
		host(dom, { view, render: this.render, id })
		return true
	}
	destroy(dom: HTMLElement) {
		mounts.get(dom)?.host(dom)
		mounts.delete(dom)
	}
}
