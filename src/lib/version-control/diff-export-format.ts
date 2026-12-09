import { diffLines } from 'diff'
import type { DiffFile, ExportFormat, ExportLayout, PreviewContent } from './types'

const xml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const cdata = (s: string) => '<![CDATA[' + s.replaceAll(']]>', ']]]]><![CDATA[>') + ']]>'

export function formatFile(file: Pick<DiffFile, 'path' | 'oldPath' | 'status'>, format: ExportFormat, layout: ExportLayout, preview: PreviewContent) {
	const { original, modified } = preview
	const split = layout === 'split'
	let diff = ''
	if (layout === 'git-patch') diff = original
	if (layout === 'unified') {
		const changes = diffLines(original, modified, { timeout: 5000 })
		if (!changes) throw new Error('文件差异计算超时：' + file.path)
		diff = changes
			.map(change => {
				const prefix = change.added ? '+' : change.removed ? '-' : ' '
				return (change.value.match(/[^\n]*\n|[^\n]+$/g) ?? []).map(line => prefix + line).join('')
			})
			.join('')
	}
	const title = file.oldPath ? file.path + ' (from ' + file.oldPath + ')' : file.path
	if (format === 'json')
		return JSON.stringify(
			{
				path: file.path,
				oldPath: file.oldPath,
				status: file.status,
				layout: { split: 'Split', unified: 'Unified', 'git-patch': 'GitPatch' }[layout],
				content: split ? { original, modified } : { diff }
			},
			null,
			2
		)
	if (format === 'xml') {
		const body = split ? '<original>' + cdata(original) + '</original><modified>' + cdata(modified) + '</modified>' : '<diff>' + cdata(diff) + '</diff>'
		return '<file path="' + xml(file.path) + '" old_path="' + xml(file.oldPath || '') + '" status="' + xml(file.status) + '">' + body + '</file>\n'
	}
	if (format === 'txt')
		return 'FILE: ' + title + '  STATUS: ' + file.status + '\n' + (split ? '<<< ORIGINAL\n' + original + '\n>>> MODIFIED\n' + modified : diff) + '\n\n'
	const fence = (label: string, content: string) => {
		let length = 3
		for (const match of content.matchAll(/^`+/gm)) length = Math.max(length, match[0].length + 1)
		const ticks = '`'.repeat(length)
		const language = split ? (/\.([a-zA-Z0-9]+)$/.exec(file.path)?.[1] ?? 'txt') : 'diff'
		return '### ' + label + '\n' + ticks + language + '\n' + content + '\n' + ticks + '\n\n'
	}
	const body = split
		? fence('Original Version', original) + fence('Modified Version', modified)
		: fence(layout === 'git-patch' ? 'Git Patch' : 'Full Context Diff', diff)
	return `## File: ${title} (${file.status})\n\n${body}`
}
