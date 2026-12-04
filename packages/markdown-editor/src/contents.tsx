import { Decoration } from '@codemirror/view'
import { selectPreview, type NodeRule } from './projection'
import { goToHeading } from './outline'
import { ReactWidget } from './widget'

export const tableOfContents: NodeRule = (node, d) => {
	if (d.active(node)) return false
	const { headings } = d.index
	const widget = new ReactWidget('md-object', d.index.headingsKey, ({ view, dom }) => (
		<nav className='md-toc' aria-label='文章目录'>
			<button type='button' aria-label='编辑目录标记' onClick={() => {
				const from = view.posAtDOM(dom)
				selectPreview(view, from, from + node.to - node.from)
			}}>目录</button>
			<ol>{headings.map(({ from, level, title }) => (
				<li key={from} style={{ paddingInlineStart: (level - 1) + 'em' }}>
					<button type='button' onClick={() => goToHeading(view, from)}>{title}</button>
				</li>
			))}</ol>
		</nav>
	), true)
	d.add(node.from, node.to, Decoration.replace({ widget, block: true }))
	return false
}
