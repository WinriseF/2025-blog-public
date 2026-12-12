import assert from 'node:assert/strict'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'
import { selectMarkdownFile } from './toolbar.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
	const page = await browser.newPage({ viewport: { width: 1200, height: 820 } })
	page.setDefaultTimeout(7000)
	page.on('dialog', dialog => dialog.accept())
	const errors = []
	page.on('pageerror', error => errors.push(error.stack))
	const body = page.locator('.cm-content')
	const toggle = async source => {
		const button = page.getByRole('button', { name: source ? '原文' : '排版', exact: true })
		await button.click()
		assert.equal(await button.getAttribute('aria-pressed'), 'true')
		assert.equal(await page.getByRole('group', { name: '编辑模式' }).getByRole('button', { pressed: true }).count(), 1)
		await page.waitForFunction(source => document.querySelector('.md-live').dataset.mode === (source ? 'source' : 'formatted'), source)
		await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
	}
	const state = () => body.evaluate(el => {
		const view = el.cmTile.root.view, { anchor, head } = view.state.selection.main
		return { anchor, head, doc: view.state.doc.toString(), y: view.coordsAtPos(head)?.top }
	})
	const select = (anchor, head = anchor, scrollIntoView = false) => body.evaluate((el, [anchor, head, scrollIntoView]) => {
		const view = el.cmTile.root.view
		view.dispatch({ selection: { anchor, head }, scrollIntoView })
		view.focus()
	}, [anchor, head, scrollIntoView])
	const at = async (anchor, head = anchor) => {
		const s = await state()
		assert.deepEqual([s.anchor, s.head], [anchor, head])
	}
	await page.goto(baseUrl + '/toolbox/markdown')
	await page.getByRole('button', { name: '打开文件', exact: true }).waitFor()
	const metadata = '---\nagent:\n  method: GET\ntitle: Example\n---\n\n# Body'
	await selectMarkdownFile(page, 'metadata.md', metadata)
	await body.getByRole('heading', { name: 'Body' }).waitFor()
	assert.equal(await body.getByText('agent:', { exact: true }).count(), 0)
	await toggle(true)
	assert.ok(await body.getByText('agent:', { exact: true }).isVisible())
	assert.equal((await state()).doc, metadata)
	await select(metadata.indexOf('GET'))
	await toggle(false)
	await at(metadata.indexOf('GET'))
	assert.ok(await body.getByText('method: GET', { exact: true }).isVisible())
	await select(metadata.length)
	assert.equal(await body.getByText('agent:', { exact: true }).count(), 0)
	const doc = '# Test\n\n**Bold text**\n\n| A | B |\n|---|---|\n| D | A\\|B |\n\n$$\nx+y\na+b\n$$\n\n```js\nlet a=1\n```\n\nEnd'
	await selectMarkdownFile(page, 'modes.md', doc)
	await body.getByText('End', { exact: true }).click()
	await body.evaluate(el => { window.originalView = el.cmTile.root.view })
	await select(16, 10)
	await toggle(true)
	await at(16, 10)
	assert.equal(await body.locator('.md-table,.md-math,.code-block-wrapper,h1,strong').count(), 0)
	assert.ok(await body.getByText('| D | A\\|B |', { exact: true }).isVisible())
	await toggle(false)
	await at(16, 10)
	await select(doc.indexOf('Bold') + 2)
	await toggle(true)
	await page.keyboard.type('X')
	await toggle(false)
	await at(doc.indexOf('Bold') + 3)
	await page.keyboard.press('ControlOrMeta+z')
	assert.equal((await state()).doc, doc)
	assert.ok(await body.evaluate(el => window.originalView === el.cmTile.root.view))

	const cell = body.locator('.md-cell').filter({ hasText: 'A|B' })
	await cell.click()
	await cell.evaluate(el => window.getSelection().setBaseAndExtent(el.firstChild, 3, el.firstChild, 2))
	const pipe = doc.indexOf('A\\|B')
	await toggle(true)
	await at(pipe + 4, pipe + 3)
	await toggle(false)
	assert.ok(await cell.evaluate(el => document.activeElement === el && window.getSelection().anchorOffset === 3 && window.getSelection().focusOffset === 2))
	await toggle(true)
	await select(pipe + 2) // Inside the escaped pipe, between the backslash and pipe.
	await toggle(false)
	await toggle(true)
	await at(pipe + 2)
	await select(doc.indexOf('x+y') + 1)
	await toggle(false)
	const tex = page.getByRole('textbox', { name: '公式正文' })
	await tex.waitFor()
	assert.equal(await tex.evaluate(el => el.selectionStart), 1)
	await page.keyboard.type('T')
	await toggle(true)
	await at(doc.indexOf('x+y') + 2)
	assert.ok((await state()).doc.includes('xT+y'))
	await toggle(false)
	assert.equal(await tex.evaluate(el => el.selectionStart), 2)
	await toggle(true)
	const withTex = (await state()).doc
	const lang = withTex.indexOf('```js') + 4
	await select(lang)
	await toggle(false)
	assert.ok(await page.getByRole('textbox', {name:'代码块语言'}).evaluate(el => document.activeElement === el && el.selectionStart === 1))
	await toggle(true)
	await at(lang)
	await select(withTex.indexOf('```js'), withTex.indexOf('```js')+3)
	await page.keyboard.type('~~~')
	assert.ok((await state()).doc.includes('~~~js'))

	// A mode switch does not change clean/dirty state or interrupt native composition.
	await selectMarkdownFile(page, 'ime.md', 'plain text')
	await body.getByText('plain text', {exact:true}).click()
	await select(5)
	await toggle(true)
	assert.equal(await page.getByText('未保存', {exact:true}).count(), 0)
	const cdp = await page.context().newCDPSession(page)
	await cdp.send('Input.imeSetComposition', {text:'zhong', selectionStart:5, selectionEnd:5})
	await page.getByRole('button', {name:'排版',exact:true}).click()
	assert.equal(await page.locator('.md-live').getAttribute('data-mode'), 'source')
	await cdp.send('Input.insertText', {text:'中文'})
	await page.waitForFunction(() => document.querySelector('.md-live').dataset.mode === 'formatted')
	await at(7)
	assert.equal((await state()).doc, 'plain中文 text')

	// Returning to the same logical position must also preserve the reading viewport.
	const longDoc = Array.from({length: 900}, (_, i) => '## Heading ' + i + '\n\nLine ' + i + ' **with text**').join('\n\n')
	await selectMarkdownFile(page, 'long.md', longDoc)
	await body.getByText('Heading 0', {exact:true}).waitFor()
	const middle = longDoc.indexOf('Line 473') + 4
	await select(middle, middle, true)
	await page.waitForFunction(() => {
		const v = document.querySelector('.cm-content').cmTile.root.view, pos = v.state.selection.main.head
		return pos >= v.viewport.from && pos <= v.viewport.to && v.coordsAtPos(pos)
	})
	await body.evaluate(el => {
		const v = el.cmTile.root.view
		window.scrollBy(0, v.coordsAtPos(v.state.selection.main.head).top - 300)
	})
	await page.waitForTimeout(150)
	for (const source of [true, false]) {
		const before = (await state()).y
		await toggle(source)
		await at(middle)
		const moved = (await state()).y - before
		assert.ok(Math.abs(moved) < 28, `Visible caret moved ${moved}px switching to ${source ? 'source' : 'layout'}`)
	}
	await page.evaluate(() => window.scrollBy(0, 4500))
	await page.waitForTimeout(150)
	const reading = await body.evaluate(el => {
		const v = el.cmTile.root.view, pos = v.posAtCoords({x: el.getBoundingClientRect().left + 5, y: 100}, false)
		return {pos, y: v.coordsAtPos(pos).top}
	})
	await toggle(true)
	await at(middle)
	const readingY = await body.evaluate((el,pos) => el.cmTile.root.view.coordsAtPos(pos)?.top, reading.pos)
	assert.ok(readingY !== undefined && Math.abs(readingY - reading.y) < 100, 'Lost offscreen reading anchor: ' + readingY)
	assert.deepEqual(errors, [])
	console.log('Passed whole-document mode, caret, reversed selections, widget positions, history and editable source delimiters')
} finally { await browser.close() }
