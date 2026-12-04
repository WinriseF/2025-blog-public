import { expect, it, vi } from 'vitest'
import { markdownBlob, markdownStatistics, readMarkdown, saveMarkdown, Text } from '@winrisef/markdown-editor/document'

const boundary = 256 * 1024

it('counts source lines, Chinese characters, English words and Unicode characters', () => {
	expect(markdownStatistics(Text.of(['# Hi中文 🐱', '', "It's OK!"]))).toEqual({ lines: 3, words: 5, characters: 18 })
	expect(markdownStatistics(Text.empty)).toEqual({ lines: 1, words: 0, characters: 0 })
	expect(markdownStatistics(Text.of(['𠀀A', '']))).toEqual({ lines: 2, words: 2, characters: 3 })
})

it('decodes split UTF-8 characters and CRLF without reading the entire file at once', async () => {
	for (const content of ['a'.repeat(boundary - 5) + '🌙中文\r\n末行', 'b'.repeat(boundary - 4) + '\r\n末行']) {
		const file = new File(['\uFEFF', content], '观星.md')
		const wholeFile = vi.spyOn(file, 'arrayBuffer')
		const snapshot = await readMarkdown(file)
		expect(wholeFile).not.toHaveBeenCalled()
		expect(snapshot.doc.toString()).toBe(content.replaceAll('\r\n', '\n'))
		expect(await markdownBlob(snapshot.doc, snapshot).bytes()).toEqual(await new Blob(['\uFEFF', content]).bytes())
	}
})

it('preserves a surrogate pair at the export boundary and rejects invalid or cancelled reads', async () => {
	const value = 'a'.repeat(boundary - 1) + '🌙'
	expect(await markdownBlob(Text.of([value])).text()).toBe(value)
	await expect(readMarkdown(new Blob([new Uint8Array([0xc3])]))).rejects.toThrow()
	await expect(readMarkdown(new Blob(['正文\0']))).rejects.toThrow('二进制')
	await expect(readMarkdown(new Blob(['正文']), AbortSignal.abort())).rejects.toThrow()
})

it('keeps same-size external changes on disk, including changes beyond the first chunk', async () => {
	const prefix = 'a'.repeat(boundary)
	const snapshot = await readMarkdown(new File([prefix, 'x'], 'note.md'))
	const createWritable = vi.fn()
	const handle = { getFile: async () => new File([prefix, 'y'], 'note.md'), createWritable } as unknown as FileSystemFileHandle
	expect(await saveMarkdown(handle, Text.of(['edit']), snapshot)).toBeNull()
	expect(createWritable).not.toHaveBeenCalled()
})

it('exports an unchanged document with its original mixed line endings', async () => {
	const source = new Blob(['\uFEFF# 记录\r\n\r\n甲\n乙\r丙'])
	const snapshot = await readMarkdown(source)
	expect(await markdownBlob(snapshot.doc, snapshot).bytes()).toEqual(await source.bytes())
})

it('reuses unchanged text across edits while preserving counts, Unicode and draft bytes', async () => {
	const lines = Array.from({ length: 20000 }, (_, i) => i % 4 === 0 ? '' : '中文 🐱 testing-it 𠀀')
	for (const breaks of [['\n'], ['\r\n'], ['\r', '\r\n', '\n']]) {
		const raw = '\uFEFF' + lines.map((line, i) => (i ? breaks[i % breaks.length] : '') + line).join('')
		const file = new Blob([raw])
		const snapshot = await readMarkdown(file)
		expect(await snapshot.source.bytes()).toEqual(await file.bytes())
		const original = markdownStatistics(snapshot.doc)
		const row = snapshot.doc.line(10402)
		const edited = snapshot.doc.replace(row.from, row.to, Text.of(['新🌙', '']))
		expect(markdownStatistics(edited)).toEqual({
			lines: original.lines + 1, words: original.words - 3,
			characters: original.characters - [...row.text].length + 3
		})
		const result = [...lines]
		result.splice(row.number - 1, 1, '新🌙', '')
		expect(await markdownBlob(edited, snapshot).bytes()).toEqual(
			new TextEncoder().encode('\uFEFF' + result.join(snapshot.newline)))
	}
})
