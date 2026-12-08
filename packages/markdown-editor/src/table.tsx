import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { SyntaxNode } from '@lezer/common'
import { dialectTags } from './dialects'
import { marked, type Lexer } from 'marked'
import { Decoration } from '@codemirror/view'
import type { MarkdownFeature, Display } from './projection'
import { EditorSelection, EditorState } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { useModeField } from './editing-mode'
import { leaveBlock } from './writing'
import { clipboardGrid, encodeCell } from './table-paste'
import { patchBlock, blockedReplacement } from './block-edit'
import { ReactWidget } from './widget'
import { flushSync } from 'react-dom'
import { MarkdownImageSource, mountPreview, sanitizeMarkdownHtml } from './safe-html'
import { undo, redo } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import { AlignLeft, AlignCenter, AlignRight, Grid2X2, Trash2 } from 'lucide-react'

const alignments = [
	['左对齐', AlignLeft, ':---'],
	['居中对齐', AlignCenter, ':---:'],
	['右对齐', AlignRight, '---:']
] as const

function tableRow(cells: string[]) {
	return '|' + cells.map(text => text.replace(/\\$/, '\\ ')).join('|') + '|'
}

const decodeCell = (text: string) => text.replace(/(\\*)\\\|/g, (_, pairs: string) => pairs.slice(pairs.length / 2) + '|')

function cellMarkup(cell: SyntaxNode, text: string) {
	if (!cell.firstChild) return text.trim()
	let pos = 0, html = ''
	cell.cursor().iterate(({ node }) => {
		const tag = node.parent && dialectTags[node.parent.name]
		if (node.name !== 'InlineCode' && !(tag && node.name.endsWith('Mark'))) return
		const from = node.from - cell.from, to = node.to - cell.from
		html += text.slice(pos, from).replace(/\\\|/g, '|')
		if (node.name === 'InlineCode') html += decodeCell(text.slice(from, to))
		else html += node.from === node.parent!.from ? '<' + tag + '>' : '</' + tag + '>'
		pos = to
		return false
	})
	return (html + text.slice(pos).replace(/\\\|/g, '|')).trim()
}

type CellValue = { from: number; contentFrom: number; value: string; text: string; markup: string }

function cellEdit(line: string, cell: CellValue, value: string) {
	const from = cell.contentFrom, to = from + cell.value.length
	// Keep the following column delimiter unescaped in compact rows.
	const insert = value.endsWith('\\') && line[to] === '|' ? value + ' ' : value
	return { from, to, insert }
}

// Keep row padding for edits. Lezer already identifies the real pipes and inline syntax.
function tableRows(table: SyntaxNode, raw: string) {
	const rows = [table.getChild('TableHeader')!, table.getChild('TableDelimiter')!, ...table.getChildren('TableRow')]
	return rows.map(row => {
		const start = row.from - table.from, line = raw.slice(start, row.to - table.from)
		const cells: CellValue[] = []
		let from = 0, markup = ''
		function finish(to: number) {
			const text = line.slice(from, to)
			const value = text.trim()
			if (value || (from > 0 && to < line.length) || (to === line.length && !cells.length)) {
				const padding = value ? text.length - text.trimStart().length : Math.floor(text.length / 2)
				cells.push({ from, contentFrom: from + padding, value, text, markup })
			}
			from = to + 1
			markup = ''
		}
		if (row.name === 'TableDelimiter') {
			for (const pipe of line.matchAll(/\|/g)) finish(pipe.index)
		} else {
			for (let child = row.firstChild; child; child = child.nextSibling) {
				if (child.name === 'TableDelimiter') finish(child.from - row.from)
				if (child.name === 'TableCell') markup = cellMarkup(child, line.slice(child.from - row.from, child.to - row.from))
			}
		}
		finish(line.length)
		return { start, line, cells, delimited: !!row.getChild('TableDelimiter') }
	})
}

function Cell({ cell, sourceOffset, lexer, readOnly, write, paste }: { cell?: CellValue; sourceOffset: number; lexer: Lexer; readOnly: boolean; write: (text: string) => void; paste: (grid: string[][]) => void }) {
	const ref = useRef<HTMLSpanElement>(null)

	// A literal pipe following N backslashes has 2N + 1 backslashes in a table row.
	const text = decodeCell(cell?.value ?? '')
	const markup = cell?.markup ?? ''
	const bindImage = useContext(MarkdownImageSource)
	const release = useRef<(() => void) | void>(undefined)
	const html = useMemo(() => sanitizeMarkdownHtml(marked.Parser.parseInline(lexer.inlineTokens(markup))), [lexer, markup])
	function clearPreview() {
		release.current?.()
		release.current = undefined
	}
	function show(cell: HTMLElement) {
		clearPreview()
		release.current = mountPreview(cell, html, bindImage)
	}
	useLayoutEffect(() => {
		const cell = ref.current!
		if (cell !== cell.ownerDocument.activeElement) show(cell)
		else if (cell.textContent?.trim() !== text) cell.textContent = text
		return clearPreview
	}, [html, text, bindImage])
	return (
		<span
			ref={ref}
			className='md-cell'
			data-source-offset={sourceOffset}
			data-source-length={cell?.value.length ?? 0}
			contentEditable={readOnly ? false : 'plaintext-only'}
			suppressContentEditableWarning
			tabIndex={readOnly ? -1 : 0}
			onFocus={({ currentTarget: cell }) => {
				clearPreview()
				if (cell.textContent !== text || cell.childElementCount) cell.textContent = text
			}}
			onBlur={({ currentTarget: cell }) => {
				show(cell)
			}}
			onInput={event => write(encodeCell((event.currentTarget.textContent ?? '').replace(/\r?\n/g, ' ')))}
			onPaste={event => {
				event.preventDefault()
				if (readOnly) return
				const grid = clipboardGrid(event.clipboardData.getData('text/plain'))
				if (grid) { paste(grid); return }
				document.execCommand('insertText', false, event.clipboardData.getData('text/plain').replace(/\r?\n/g, ' '))
			}}
		/>
	)
}

type Props = { hit?: [number, number]; view: EditorView; dom: HTMLElement; raw: string; links: Display['links']; table: SyntaxNode; readOnly: boolean }
function EditableTable({ hit, view, dom, raw, links, table, readOnly }: Props) {
	const sizeButton = useRef<HTMLButtonElement>(null)
	const [column, setColumn] = useState(0)
	const [deletion, setDeletion] = useState<{ raw: string; tail: number } | null>(null)
	const [size, setSize] = useState<[number, number] | null>(null)
	const rows = useMemo(() => tableRows(table, raw), [table, raw])
	const width = rows[0].cells.length, height = rows.length - 1
	const gridWidth = 6, gridHeight = 10
	const align = rows[1].cells.map(({ text }) => {
		const mark = text.trim()
		return mark.endsWith(':') ? (mark.startsWith(':') ? 'center' : 'right') : mark.startsWith(':') ? 'left' : undefined
	})
	const lexer = useMemo(() => {
		const lexer = new marked.Lexer()
		Object.assign(lexer.tokens.links, links)
		return lexer
	}, [links])
	const patch = (start: number, end: number, insert: string) => {
		patchBlock(view, view.posAtDOM(dom), raw, { from: start, to: end, insert })
	}
	const removeTable = (end: number) => {
		patch(0, end, '')
		setDeletion(null)
		view.focus()
	}
	const writeCell = (r: number, c: number, value: string) => {
		const { line, start, cells } = rows[r]
		const cell = cells[c]
		if (cell) {
			const trimmed = value.trim()
			if (cell.value === trimmed) return
			const { from, to, insert } = cellEdit(line, cell, trimmed)
			patch(start + from, start + to, insert)
		} else {
			const row = cells.map(cell => cell.text)
			while (row.length < c) row.push(' ')
			row.push(' ' + value.trim() + ' ')
			patch(start, start + line.length, tableRow(row))
		}
	}
	const pasteGrid = (r: number, c: number, grid: string[][]) => {
		const cols = grid.reduce((n, line) => Math.max(n, c + line.length), width)
		const first = r === 0 ? 0 : r - 1
		const count = Math.max(height, first + grid.length)
		if (cols * count > width * height + Math.max(10000, width, height)) {
			window.alert('粘贴区域超过本次表格扩展上限')
			return
		}
		const prefix = raw.slice(rows[0].line.length + 1, rows[1].start)
		const result: string[] = []
		for (let i = 0; i <= count; i++) {
			const row = rows[i]
			const data = i === 1 ? undefined : grid[(i === 0 ? 0 : i - 1) - first]
			let line = row?.line ?? '|'
			const cells = row?.cells ?? []
			if (data) for (let j = Math.min(cells.length, c + data.length) - 1; j >= c; j--) {
				const { from, to, insert } = cellEdit(line, cells[j], encodeCell(data[j - c]))
				line = line.slice(0, from) + insert + line.slice(to)
			}
			if (cols > width || data || !row) for (let j = cells.length; j < cols; j++) {
				if (j === cells.length && !/(?:^|[^\\])(?:\\\\)*\|\s*$/.test(line)) line += line.endsWith('\\') ? ' |' : '|'
				line += ' ' + (i === 1 ? '---' : encodeCell(data?.[j - c] ?? '')) + ' |'
			}
			const gap = i === 0 ? '' : row ? raw.slice(rows[i - 1].start + rows[i - 1].line.length, row.start) : '\n' + prefix
			result.push(gap, line)
		}
		patch(0, raw.length, result.join(''))
	}
	const resize = (cols: number, count: number) => {
		const prefix = raw.slice(rows[0].line.length + 1, rows[1].start)
		if (cols === width && count > height) {
			const emptyRow = '\n' + prefix + '|' + '   |'.repeat(width)
			patch(raw.length, raw.length, emptyRow.repeat(count - height))
		} else if (cols === width && count < height) {
			patch(rows[count].start + rows[count].line.length, raw.length, '')
		} else if (cols !== width) {
			const next = Array.from(
				{ length: count + 1 },
				(_, r) => tableRow(Array.from({ length: cols }, (_, c) => rows[r]?.cells[c]?.text ?? (r === 1 ? ' --- ' : '   ')))
			).join('\n' + prefix)
			patch(0, raw.length, next)
		}
		setColumn(Math.min(column, cols - 1))
		setSize(null)
	}
	const move = (index: number) => {
		const cell = dom.querySelectorAll<HTMLElement>('.md-cell')[index]
		if (!cell) return
		cell.focus()
		window.getSelection()?.selectAllChildren(cell)
	}
	const leave = (after: boolean) => {
		const pos = view.posAtDOM(dom) + (after ? raw.length : 0)
		leaveBlock(view, pos, after ? 1 : -1)
	}
	useLayoutEffect(() => {
		dom.querySelector('.md-cell-match')?.scrollIntoView({ block: 'center', inline: 'nearest' })
	}, [dom, hit?.[0], hit?.[1]])
	const cellOffset = (cell: HTMLElement, node: Node, offset: number) => {
		const prefix = cell.ownerDocument.createRange()
		prefix.selectNodeContents(cell)
		prefix.setEnd(node, offset)
		return view.posAtDOM(dom) + Number(cell.dataset.sourceOffset) + encodeCell(prefix.toString()).length
	}
	useModeField(view, dom, {
		read(cell) {
			const sel = dom.ownerDocument.getSelection()
			if (!(cell instanceof HTMLElement) || !cell.matches('.md-cell') || !sel?.anchorNode || !sel.focusNode ||
				!cell.contains(sel.anchorNode) || !cell.contains(sel.focusNode)) return null
			return EditorSelection.range(cellOffset(cell, sel.anchorNode, sel.anchorOffset), cellOffset(cell, sel.focusNode, sel.focusOffset))
		},
		restore(range) {
			const start = view.posAtDOM(dom)
			if (range.from < start || range.to > start + raw.length) return false
			let nearest: HTMLElement | undefined, distance = Infinity
			for (const cell of dom.querySelectorAll<HTMLElement>('.md-cell')) {
				const from = start + Number(cell.dataset.sourceOffset), to = from + Number(cell.dataset.sourceLength)
				const gap = Math.max(from - range.from, range.to - to, 0)
				if (gap < distance) { nearest = cell; distance = gap }
				if (gap === 0) break
			}
			if (!nearest || distance && !range.empty) return false
			nearest.focus({ preventScroll: true })
			const from = start + Number(nearest.dataset.sourceOffset), text = nearest.textContent ?? ''
			const offset = (pos: number) => {
				let low = 0, high = text.length
				while (low < high) {
					const mid = Math.ceil((low + high) / 2)
					if (encodeCell(text.slice(0, mid)).length <= pos - from) low = mid
					else high = mid - 1
				}
				return low
			}
			const node = nearest.firstChild ?? nearest
			nearest.ownerDocument.getSelection()?.setBaseAndExtent(node, offset(range.anchor), node, offset(range.head))
			return true
		}
	})
	// Native selection inside a contenteditable cell cannot extend into CodeMirror.
	// Hand the drag to the source editor only once the pointer leaves the table.
	useLayoutEffect(() => {
		const owner = dom.ownerDocument
		let drag: AbortController | undefined
		const start = (event: MouseEvent) => {
			const cell = event.target instanceof Element ? event.target.closest<HTMLElement>('.md-cell') : null
			if (!cell || event.button !== 0 || event.shiftKey || readOnly) return
			drag?.abort()
			const controller = drag = new AbortController()
			let anchor: number | undefined
			let crossed = false
			const doc = view.state.doc
			const move = (move: MouseEvent) => {
				if (!move.buttons || view.state.doc !== doc) { controller.abort(); return }
				if (anchor === undefined) {
					const selection = owner.getSelection()
					if (!selection?.anchorNode || !cell.contains(selection.anchorNode)) return
					anchor = cellOffset(cell, selection.anchorNode, selection.anchorOffset)
				}
				if (dom.contains(move.target as Node) && !crossed) return
				const head = view.posAtCoords({ x: move.clientX, y: move.clientY })
				if (head === null) return
				crossed = true
				move.preventDefault()
				view.dispatch({ selection: { anchor, head }, userEvent: 'select.pointer' })
				view.focus()
			}
			owner.addEventListener('mousemove', move, { capture: true, signal: controller.signal })
			owner.addEventListener('mouseup', () => controller.abort(), { once: true, signal: controller.signal })
		}
		dom.addEventListener('mousedown', start)
		return () => { drag?.abort(); dom.removeEventListener('mousedown', start) }
	}, [view, dom, readOnly])
	const renderRow = (r: number) => {
		const Tag = r === 0 ? 'th' : 'td'
		const row = rows[r]
		return (
			<tr key={r}>
				{align.map((alignment, c) => {
					const cell = row.cells[c]
					const from = row.start + (cell?.from ?? row.line.length)
					const matched = cell && hit && hit[0] < from + cell.text.length && hit[1] > from
					return <Tag key={c} className={matched ? 'md-cell-match' : undefined} style={{ textAlign: alignment ?? undefined }} onFocus={() => setColumn(c)}>
						<Cell cell={cell} sourceOffset={row.start + (cell?.contentFrom ?? row.line.length)} lexer={lexer} readOnly={readOnly}
							write={value => writeCell(r, c, value)} paste={grid => pasteGrid(r, c, grid)} />
					</Tag>
				})}
			</tr>
		)
	}

	return (
		<div className='md-table'>
			{!readOnly && (
				<div className='md-table-tools' role='toolbar' aria-label='表格编辑'>
					<div
						className='md-table-picker'
						onPointerLeave={e => {
							if (e.pointerType !== 'touch') setSize(null)
						}}
						onBlur={e => {
							if (!e.currentTarget.contains(e.relatedTarget)) setSize(null)
						}}
						onKeyDown={e => {
							if (size && e.key === 'Escape') {
								setSize(null)
								sizeButton.current?.focus()
							}
						}}>
						<button ref={sizeButton} aria-label='调整表格' aria-expanded={!!size} onClick={() => setSize(size ? null : [width, height])}>
							<Grid2X2 />
						</button>
						{size && (
							<div className='md-table-grid'
								onMouseDown={event => { if (event.target instanceof HTMLButtonElement) event.preventDefault() }}>
								{Array.from({ length: gridHeight * gridWidth }, (_, i) => {
									const x = (i % gridWidth) + 1,
										y = Math.floor(i / gridWidth) + 1
									return (
										<button
											key={i}

											aria-label={`${x} 列 ${y} 行`}
											data-on={x <= size[0] && y <= size[1]}
											onMouseEnter={() => setSize([x, y])}
											onFocus={() => setSize([x, y])}
											onClick={() => {
												resize(x, y)
												sizeButton.current?.focus()
											}}
										/>
									)
								})}
								<output>{size.join(' × ')}</output>
								<form className='md-table-size' onSubmit={event => {
									event.preventDefault()
									const form = event.currentTarget
									const fields = new FormData(form), cols = Number(fields.get('columns')), rows = Number(fields.get('rows'))
									const growth = Math.max(10000, width, height)
									if (cols * rows > width * height + growth) {
										const input = form.elements.namedItem('rows') as HTMLInputElement
										input.setCustomValidity('一次最多新增 ' + growth + ' 个单元格')
										input.reportValidity()
										input.setCustomValidity('')
										return
									}
									resize(cols, rows)
									sizeButton.current?.focus()
								}}>
									<label>列<input type='number' name='columns' min='1' required defaultValue={width} /></label>
									<label>行<input type='number' name='rows' min='1' required defaultValue={height} /></label>
									<button type='submit'>应用</button>
								</form>
							</div>
						)}
					</div>
					{alignments.map(([label, Icon, mark]) => (
						<button key={label} aria-label={label} onClick={() => writeCell(1, column, mark)}>
							<Icon />
						</button>
					))}
					<button
						className='md-remove-table'
						aria-label='删除表格'
						onClick={() => {
							let end = raw.length
							for (let r = rows.length - 1; r >= 2 && !rows[r].delimited; r--) end = rows[r].start
							if (end < raw.length) { setDeletion({ raw, tail: end }); return }
							removeTable(end)
						}}>
						<Trash2 />
					</button>
				</div>
			)}
			{!readOnly && deletion?.raw === raw && <div role="group" aria-label="确认删除表格" className="md-table-deletion">
				<p>以下末尾文字也属于表格。删除表格时要保留吗？</p>
				<pre>{raw.slice(deletion.tail)}</pre>
				<button type="button" onClick={() => removeTable(deletion.tail)}>保留文字并删表</button>
				<button type="button" onClick={() => removeTable(raw.length)}>连同文字删除</button>
				<button type="button" onClick={() => setDeletion(null)}>取消</button>
			</div>}
			<table
				onKeyDown={e => {
					if (readOnly || e.nativeEvent.isComposing) return
					const current = (e.target as HTMLElement).closest('td,th') as HTMLTableCellElement | null
					if (!current) return
					const row = (current.parentElement as HTMLTableRowElement).rowIndex,
						index = row * width + current.cellIndex
					if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
						e.preventDefault()
						window.getSelection()?.selectAllChildren(e.target as HTMLElement)
						return
					}
					if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
						e.preventDefault()
						;(e.shiftKey ? redo : undo)(view)
						return
					}
					if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
						e.preventDefault()
						leave(true)
						return
					}
					if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
						const selection = window.getSelection()
						const cell = e.target as HTMLElement
						if (!selection?.isCollapsed || !selection.rangeCount || !cell.contains(selection.anchorNode)) return
						const after = e.key === 'ArrowDown'
						const range = selection.getRangeAt(0).cloneRange()
						if (after) range.setEnd(cell, cell.childNodes.length)
						else range.setStart(cell, 0)
						const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0)
						if (rects.length && rects.at(-1)!.top - rects[0].top > 2) return
						e.preventDefault()
						const next = index + (after ? width : -width)
						if (next < 0 || next >= width * height) leave(after)
						else {
							move(next)
							if (after) selection.collapseToStart()
							else selection.collapseToEnd()
						}
						return
					}
					if (e.key !== 'Tab' && e.key !== 'Enter') return
					e.preventDefault()
					const next = index + (e.shiftKey ? -1 : 1) * (e.key === 'Enter' ? width : 1)
					if (next < 0) leave(false)
					else if (next >= width * height) {
						flushSync(() => resize(width, height + 1))
						move(next)
					} else move(next)
				}}>
				<thead>{renderRow(0)}</thead>
				<tbody>{rows.slice(2).map((_, i) => renderRow(i + 2))}</tbody>
			</table>
		</div>
	)
}

// Source search may replace cell text. Row separators and column delimiters
// belong to the table commands, which update the entire structure atomically.
const protectTableSearch = EditorState.transactionFilter.of(tr => {
	if (!tr.isUserEvent('input.replace') || !tr.docChanged) return tr
	let safe = true
	tr.changes.iterChanges((from, to, start, end, inserted) => {
		syntaxTree(tr.startState).iterate({ from, to, enter(node) {
			if (node.name !== 'Table') return
			if (to <= node.from || from >= node.to) return false
			let cell = node.node.resolve(from, 1)
			while (cell.parent && cell.name !== 'TableCell') cell = cell.parent
			if (cell.name !== 'TableCell' || to > cell.to || inserted.lines > 1) safe = false
			const pipes = (line: string) => [...line.matchAll(/(\\*)\|/g)].filter(m => m[1].length % 2 === 0).length
			if (pipes(tr.startState.doc.lineAt(from).text) !== pipes(tr.newDoc.lineAt(start).text)) safe = false
			return false
		} })
	})
	return safe ? tr : { effects: blockedReplacement.of() }
})

export const editableTables: MarkdownFeature = {
	extensions: protectTableSearch,
	rules: {
		Table(node, d) {
			const raw = d.text(node), table = node.toTree().topNode, links = d.links
			const hit = d.searchHit(node)
			const widget = new ReactWidget(
				'md-object',
				JSON.stringify([raw, d.index.linksKey, hit]),
				ctx => <EditableTable {...ctx} hit={hit} raw={raw} table={table} links={links} />,
				true
			)
			d.add(node.from, node.to, Decoration.replace({ widget, mdObject: true, block: true, inclusiveStart: node.from > 0, inclusiveEnd: node.to < d.state.doc.length }))
			return false
		}
	}
}
