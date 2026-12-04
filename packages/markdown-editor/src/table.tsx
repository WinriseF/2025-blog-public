import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { SyntaxNode } from '@lezer/common'
import { dialectTags } from './dialects'
import { marked, type Lexer } from 'marked'
import { Decoration } from '@codemirror/view'
import type { MarkdownFeature, Display } from './projection'
import { ReactWidget } from './widget'
import { flushSync } from 'react-dom'
import DOMPurify from 'dompurify'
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

type CellValue = { from: number; text: string; markup: string }

// Keep row padding for edits. Lezer already identifies the real pipes and inline syntax.
function tableRows(table: SyntaxNode, raw: string) {
	const rows = [table.getChild('TableHeader')!, table.getChild('TableDelimiter')!, ...table.getChildren('TableRow')]
	return rows.map(row => {
		const start = row.from - table.from, line = raw.slice(start, row.to - table.from)
		const cells: CellValue[] = []
		let from = 0, markup = ''
		function finish(to: number) {
			const text = line.slice(from, to)
			if (text.trim() || (from > 0 && to < line.length) || (to === line.length && !cells.length))
				cells.push({ from, text, markup })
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
		return { start, line, cells }
	})
}

function Cell({ cell, lexer, readOnly, write }: { cell?: CellValue; lexer: Lexer; readOnly: boolean; write: (text: string) => void }) {
	const ref = useRef<HTMLSpanElement>(null)

	// A literal pipe following N backslashes has 2N + 1 backslashes in a table row.
	const text = decodeCell(cell?.text.trim() ?? '')
	const markup = cell?.markup ?? ''
	const html = useMemo(() => DOMPurify.sanitize(marked.Parser.parseInline(lexer.inlineTokens(markup))), [lexer, markup])
	useLayoutEffect(() => {
		const cell = ref.current!
		if (cell !== cell.ownerDocument.activeElement) cell.innerHTML = html
		else if (cell.textContent?.trim() !== text) cell.textContent = text
	}, [html, text])
	return (
		<span
			ref={ref}
			className='md-cell'
			contentEditable={readOnly ? false : 'plaintext-only'}
			suppressContentEditableWarning
			tabIndex={readOnly ? -1 : 0}
			onFocus={({ currentTarget: cell }) => {
				if (cell.textContent !== text) cell.textContent = text
			}}
			onBlur={({ currentTarget: cell }) => {
				cell.innerHTML = html
			}}
			onInput={event => write((event.currentTarget.textContent ?? '').replace(/\r?\n/g, ' ').replace(/(\\*)\|/g, (_, slashes: string) => slashes + slashes + '\\|'))}
			onPaste={event => {
				event.preventDefault()
				document.execCommand('insertText', false, event.clipboardData.getData('text/plain').replace(/\r?\n/g, ' '))
			}}
		/>
	)
}

type Props = { view: EditorView; dom: HTMLElement; raw: string; links: Display['links']; table: SyntaxNode; readOnly: boolean }
function EditableTable({ view, dom, raw, links, table, readOnly }: Props) {
	const sizeButton = useRef<HTMLButtonElement>(null)
	const [column, setColumn] = useState(0)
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
		if (view.state.readOnly) return
		const at = view.posAtDOM(dom)
		view.dispatch({ changes: { from: at + start, to: at + end, insert }, userEvent: 'input' })
	}
	const writeCell = (r: number, c: number, value: string) => {
		const { line, start, cells } = rows[r]
		const cell = cells[c]
		if (cell) {
			const text = cell.text.trim()
			if (text === value.trim()) return
			const leading = cell.text.length - cell.text.trimStart().length
			const from = cell.from + (text ? leading : Math.floor(leading / 2))
			const end = from + text.length
			// Leave the column delimiter unescaped when a compact cell ends in a backslash.
			const space = value.trimEnd().endsWith('\\') && line[end] === '|' ? ' ' : ''
			patch(start + from, start + end, value.trim() + space)
		} else {
			const row = cells.map(cell => cell.text)
			while (row.length < c) row.push(' ')
			row.push(' ' + value.trim() + ' ')
			patch(start, start + line.length, tableRow(row))
		}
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
		const boundary = after ? pos === view.state.doc.length : pos === 0
		view.dispatch({
			changes: boundary ? { from: pos, insert: after ? '\n\n' : '\n' } : undefined,
			selection: { anchor: boundary ? pos + (after ? 2 : 0) : pos + (after ? 1 : -1) }
		})
		view.focus()
	}
	const renderRow = (r: number) => {
		const Tag = r === 0 ? 'th' : 'td'

		return (
			<tr key={r}>
				{align.map((alignment, c) => (
					<Tag key={c} style={{ textAlign: alignment ?? undefined }} onFocus={() => setColumn(c)}>
						<Cell cell={rows[r].cells[c]} lexer={lexer} readOnly={readOnly} write={value => writeCell(r, c, value)} />
					</Tag>
				))}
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
							patch(0, raw.length, '')
							view.focus()
						}}>
						<Trash2 />
					</button>
				</div>
			)}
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
					if (e.key === 'Escape') {
						e.preventDefault()
						leave(true)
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

export const editableTables: MarkdownFeature = {
	rules: {
		Table(node, d) {
			const raw = d.text(node), table = node.toTree().topNode, links = d.links
			const widget = new ReactWidget(
				'md-object',
				raw + '\n' + d.index.linksKey,
				ctx => <EditableTable {...ctx} raw={raw} table={table} links={links} />,
				true
			)
			d.add(node.from, node.to, Decoration.replace({ widget, block: true, inclusiveStart: node.from > 0, inclusiveEnd: node.to < d.state.doc.length }))
			return false
		}
	}
}
