import { describe, expect, it } from 'vitest'
import { formatFile } from '../../src/lib/version-control/diff-export-format'

const file = { path: 'a&b.txt', oldPath: null, status: 'Modified' }

describe('shared Git export format', () => {
	const sides = { original: 'first\r\n\r\nold\r\n', modified: 'first\r\n\r\nnew\r\n' }
	it('preserves CRLF and prefixes blank lines in a full-context diff', () => {
		const { content } = JSON.parse(formatFile(file, 'json', 'unified', sides))
		expect(content.diff).toBe(' first\r\n \r\n-old\r\n+new\r\n')
	})
	it('escapes XML paths and CDATA terminators', () => {
		const xml = formatFile(file, 'xml', 'split', { original: ']]>', modified: '&' })
		expect(xml).toContain('path="a&amp;b.txt"')
		expect(xml).toContain('<original><![CDATA[]]]]><![CDATA[>]]></original>')
	})
	it('keeps Markdown fences and raw patch content intact', () => {
		const original = '--- a/x\n+++ b/x\n```\n'
		expect(formatFile(file, 'markdown', 'git-patch', { original, modified: '' })).toContain('````')
		expect(formatFile(file, 'txt', 'git-patch', { original, modified: '' })).toContain(original)
	})
})
