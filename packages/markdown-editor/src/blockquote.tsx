import { Decoration } from '@codemirror/view'
import type { MarkdownConfig } from '@lezer/markdown'
import { Info, Lightbulb, MessageSquareWarning, OctagonAlert, TriangleAlert } from 'lucide-react'
import { selectPreview, type NodeRule } from './projection'
import { ReactWidget } from './widget'

const alerts = [
	['Note', Info],
	['Tip', Lightbulb],
	['Important', MessageSquareWarning],
	['Warning', TriangleAlert],
	['Caution', OctagonAlert]
] as const

export const alertParser: MarkdownConfig = {
	defineNodes: alerts.map(([title]) => ({ name: 'Alert' + title, block: true })),
	parseBlock: [
		{
			name: 'GitHubAlert',
			parse(cx, line) {
				// On continuation lines Lezer has already recorded the enclosing quote marker.
				if (line.next !== 91 || cx.depth !== 2 || cx.parentType().name !== 'Blockquote' || line.markers.length) return false
				const header = line.text.slice(line.pos).trimEnd().toUpperCase()
				const alert = alerts.find(([title]) => header === `[!${title.toUpperCase()}]`)
				if (!alert) return false
				const from = cx.lineStart + line.pos
				cx.addElement(cx.elt('Alert' + alert[0], from, from + header.length))
				cx.nextLine()
				return true
			}
		}
	]
}

export const blockquote: NodeRule = (node, d) => {
	const marker = node.firstChild?.nextSibling
	const alert = alerts.find(([title]) => marker?.name === 'Alert' + title)
	d.wrap(node, 'blockquote', 10, alert && `md-alert md-alert-${alert[0].toLowerCase()}`)
	if (!alert || !marker || d.active(marker)) return

	const [title, Icon] = alert
	const widget = new ReactWidget(
		'md-alert-label',
		title,
		() => (
			<>
				<Icon size='1em' aria-hidden='true' />
				{title}
			</>
		),
		false,
		(view, dom) => {
			const start = view.posAtDOM(dom) + 2
			selectPreview(view, start, start + title.length)
		}
	)
	d.add(marker.from, marker.to, Decoration.replace({ widget }))
}
