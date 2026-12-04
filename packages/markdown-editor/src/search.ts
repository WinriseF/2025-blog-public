import type { Text } from '@codemirror/state'
import { undo, redo } from '@codemirror/commands'
import { blockEdits, blockedReplacement } from './block-edit'
import { closeSearchPanel, findNext, findPrevious, getSearchQuery, openSearchPanel, replaceAll, replaceNext, search, searchKeymap, SearchQuery, setSearchQuery } from '@codemirror/search'
import { keymap, panels, runScopeHandlers, EditorView, type Panel } from '@codemirror/view'

function searchPanel(view: EditorView): Panel {
	const dom = document.createElement('div')
	dom.className = 'md-search'
	dom.tabIndex = -1
	dom.setAttribute('role', 'search')
	const input = document.createElement('input')
	input.type = 'search'
	input.placeholder = '搜索文档'
	input.setAttribute('aria-label', '搜索文档')
	input.setAttribute('main-field', 'true')
	const count = document.createElement('output')
	count.setAttribute('aria-live', 'polite')
	const button = (label: string, text: string, run: () => void) => {
		const el = document.createElement('button')
		el.type = 'button'
		el.title = label
		el.setAttribute('aria-label', label)
		el.textContent = text
		el.onclick = run
		return el
	}
	const iconButton = (label: string, path: string, run: () => void) => {
		const el = button(label, '', run)
		const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
		svg.setAttribute('viewBox', '0 0 24 24')
		svg.setAttribute('aria-hidden', 'true')
		const shape = document.createElementNS(svg.namespaceURI, 'path')
		shape.setAttribute('d', path)
		svg.append(shape)
		el.append(svg)
		return el
	}
	const actions = (...children: HTMLElement[]) => {
		const group = document.createElement('div')
		group.className = 'md-search-actions'
		group.append(...children)
		return group
	}
	const previous = iconButton('上一个结果', 'M12 19V5m-6 6 6-6 6 6', () => findPrevious(view))
	const next = iconButton('下一个结果', 'M12 5v14m-6-6 6 6 6-6', () => findNext(view))
	const searchRow = document.createElement('div')
	searchRow.className = 'md-search-row'
	searchRow.append(input, actions(count, previous, next, iconButton('关闭搜索', 'm18 6-12 12M6 6l12 12', () => closeSearchPanel(view))))
	const replaceInput = document.createElement('input')
	replaceInput.type = 'text'
	replaceInput.placeholder = '替换为'
	replaceInput.setAttribute('aria-label', '替换为')
	const replace = (all: boolean) => {
		if (all) replaceAll(view)
		else replaceNext(view)
		dom.focus({ preventScroll: true })
	}
	const replaceCurrent = button('替换当前匹配', '替换', () => replace(false))
	const replaceEvery = button('全部替换', '全部替换', () => replace(true))
	const replaceRow = document.createElement('div')
	replaceRow.className = 'md-search-row md-replace-row'
	replaceRow.hidden = true
	replaceRow.append(replaceInput, actions(replaceCurrent, replaceEvery))
	const toggle = iconButton('展开替换', 'm9 18 6-6-6-6', () => {
		replaceRow.hidden = !replaceRow.hidden
		toggle.setAttribute('aria-expanded', String(!replaceRow.hidden))
		toggle.setAttribute('aria-label', toggle.title = replaceRow.hidden ? '展开替换' : '收起替换')
		if (!replaceRow.hidden) replaceInput.focus()
	})
	toggle.className = 'md-search-toggle'
	toggle.setAttribute('aria-expanded', 'false')
	const notice = document.createElement('output')
	notice.className = 'md-search-notice'
	notice.hidden = true
	notice.setAttribute('role', 'status')
	dom.append(toggle, searchRow, replaceRow, notice)
	let indexedDoc: Text | undefined
	let indexedQuery: SearchQuery | undefined
	let ranges: number[] = []
	function update() {
		const query = getSearchQuery(view.state)
		if (input.value !== query.search) input.value = query.search
		if (replaceInput.value !== query.replace) replaceInput.value = query.replace
		if (indexedDoc !== view.state.doc || !indexedQuery || query.search !== indexedQuery.search ||
			query.literal !== indexedQuery.literal || query.caseSensitive !== indexedQuery.caseSensitive ||
			query.regexp !== indexedQuery.regexp || query.wholeWord !== indexedQuery.wholeWord || query.test !== indexedQuery.test) {
			ranges = []
			if (query.valid) {
				const cursor = query.getCursor(view.state)
				for (let match = cursor.next(); !match.done; match = cursor.next()) ranges.push(match.value.from, match.value.to)
			}
			indexedDoc = view.state.doc
			indexedQuery = query
		}
		const selection = view.state.selection.main, total = ranges.length / 2
		let low = 0, high = total
		while (low < high) {
			const mid = Math.floor((low + high) / 2)
			if (ranges[2 * mid] < selection.from) low = mid + 1
			else high = mid
		}
		const current = ranges[2 * low] === selection.from && ranges[2 * low + 1] === selection.to ? low + 1 : 0
		count.textContent = query.valid ? `${current}/${total}` : ''
		count.title = count.textContent
		previous.disabled = next.disabled = total === 0
		replaceInput.disabled = view.state.readOnly
		replaceCurrent.disabled = replaceEvery.disabled = view.state.readOnly || total === 0
	}
	const commit = () => {
		const query = new SearchQuery({ search: input.value, replace: replaceInput.value, literal: true })
		if (query.eq(getSearchQuery(view.state))) return false
		view.dispatch({ effects: setSearchQuery.of(query) })
		return query.valid
	}
	input.addEventListener('input', event => {
		if (commit() && !(event as InputEvent).isComposing) {
			const start = input.selectionStart, end = input.selectionEnd
			findNext(view)
			input.setSelectionRange(start, end)
		}
	})
	replaceInput.addEventListener('input', commit)
	dom.addEventListener('keydown', event => {
		if (event.isComposing) return
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && !(event.target instanceof HTMLInputElement)) {
			event.preventDefault()
			if (event.shiftKey) redo(view)
			else undo(view)
			return
		}
		if (runScopeHandlers(view, event, 'search-panel')) event.preventDefault()
		else if (event.key === 'Enter' && event.target === input) {
			event.preventDefault()
			;(event.shiftKey ? findPrevious : findNext)(view)
		} else if (event.key === 'Enter' && event.target === replaceInput) {
			event.preventDefault()
			replaceNext(view)
		}
	})
	update()
	return { dom, top: true, mount: () => { input.focus(); input.select() }, update: u => {
		if (u.transactions.some(tr => tr.effects.some(e => e.is(blockedReplacement)))) {
			notice.textContent = '匹配包含块分隔符，请调整搜索范围'
			notice.hidden = false
		} else if (u.docChanged || u.selectionSet || !getSearchQuery(u.startState).eq(getSearchQuery(u.state))) notice.hidden = true
		if (u.docChanged || u.selectionSet || u.startState.readOnly !== u.state.readOnly || !getSearchQuery(u.startState).eq(getSearchQuery(u.state))) update()
	} }
}

export function documentSearch(host: HTMLElement) {
	return [search({ top: true, literal: true, createPanel: searchPanel, scrollToMatch: range => EditorView.scrollIntoView(range, { y: 'center' }) }), panels({ topContainer: host }), keymap.of(searchKeymap.filter(binding => binding.run !== openSearchPanel))]
}

export async function searchShortcut(view: EditorView, event: KeyboardEvent, host: HTMLElement) {
	if (event.defaultPrevented || event.shiftKey || !(event.metaKey || event.ctrlKey)) return
	const key = event.key.toLowerCase()
	const replace = event.altKey && (key === 'f' || event.code === 'KeyF') ||
		event.ctrlKey && !event.metaKey && !event.altKey && key === 'h' && !/Mac|iPhone|iPad/.test(navigator.platform)
	if (!replace && (event.altKey || key !== 'f')) return
	event.preventDefault()
	if (!await view.state.facet(blockEdits).flush() || !view.dom.isConnected) return
	openSearchPanel(view)
	if (replace) {
		const toggle = host.querySelector<HTMLButtonElement>('.md-search-toggle')
		if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click()
		host.querySelector<HTMLInputElement>(getSearchQuery(view.state).valid ? '.md-replace-row input' : '[main-field]')?.focus()
	}
}
