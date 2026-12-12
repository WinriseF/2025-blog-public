// Supply a large file and the number of a prose line containing a backtick pair.
import assert from 'node:assert/strict'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const [file, line] = process.argv.slice(2)
const number = Number(line)
assert.ok(file && Number.isInteger(number) && number > 0, 'Usage: large-edit.mjs <large.md> <line>')
const browser = await chromium.launch({ channel: 'chrome' })
try {
	const page = await browser.newPage({ viewport: { width: 1510, height: 922 } })
	await page.goto(baseUrl + '/toolbox/markdown')
	const editor = page.getByRole('textbox', { name: 'Markdown 正文' })
	await page.getByRole('button', { name: '打开文件', exact: true }).waitFor()
	await page.getByLabel('选择文件', { exact: true }).setInputFiles(file)
	await page.waitForFunction(n => document.querySelector('.cm-content')?.cmTile.root.view.state.doc.lines >= n, number)
	const original = await editor.evaluate((root, n) => {
		const view = root.cmTile.root.view, line = view.state.doc.line(n)
		const close = line.text.indexOf('`', line.text.indexOf('`') + 1)
		if (close < 1) throw new Error('Expected inline code on the supplied line')
		view.dispatch({ selection: { anchor: line.from + close + 1 }, scrollIntoView: true })
		view.focus()
		return { close, text: line.text }
	}, number)
	await page.waitForFunction(() => {
		const view = document.querySelector('.cm-content').cmTile.root.view, head = view.state.selection.main.head
		return head >= view.viewport.from && head <= view.viewport.to &&
			view.state.values.some(f => f?.context?.parser && f.tree.length >= view.viewport.to)
	}, null, { timeout: 120000 })
	const top = () => editor.evaluate(root => {
		const view = root.cmTile.root.view
		return view.coordsAtPos(view.state.selection.main.head).top
	})
	await page.evaluate(y => scrollBy(0, y - 85), await top())
	await page.waitForFunction(() => {
		const view = document.querySelector('.cm-content').cmTile.root.view
		return Math.abs(view.coordsAtPos(view.state.selection.main.head).top - 85) < 2
	})
	await page.keyboard.press('Backspace')
	await page.keyboard.type('sample')
	await page.keyboard.insertText('中文🌙')
	const edited = original.text.slice(0, original.close) + 'sample中文🌙' + original.text.slice(original.close + 1)
	assert.equal(await editor.evaluate((root, n) => root.cmTile.root.view.state.doc.line(n).text, number), edited)
	assert.ok(Math.abs(await top() - 85) < 3, 'A local edit moved the line on screen')

	await page.keyboard.press('End')
	await page.evaluate(y => scrollBy(0, y - innerHeight + 32), await top())
	for (let i = 0; i < 8; i++) await page.keyboard.press('Enter')
	await page.waitForFunction(n => {
		const view = document.querySelector('.cm-content').cmTile.root.view, pos = view.state.selection.main.head
		const rect = view.coordsAtPos(pos)
		return view.state.doc.lineAt(pos).number === n + 8 && rect && rect.top >= 0 && rect.bottom <= innerHeight
	}, number)
	console.log('Deep-document backspace, typing and scrolling the caret into view passed')
} finally {
	await browser.close()
}
