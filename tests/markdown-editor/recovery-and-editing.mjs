// Run against the local editor. Each context has private drafts and file permissions.
import { waitForDraft, failDraftWrites } from './draft-helpers.mjs'
import assert from 'node:assert/strict'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'
import { openFromShelf, chooseMarkdownAction, selectMarkdownFile, downloadMarkdown } from './toolbar.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
async function open(context) {
	const page = await context.newPage()
	page.setDefaultTimeout(8000)
	page.on('dialog', dialog => dialog.accept())
	await page.goto(baseUrl + '/toolbox/markdown')
	await page.getByRole('button', { name: '新建文档' }).click()
	await page.locator('.cm-content').waitFor()
	return page
}
async function load(page, text) {
	await selectMarkdownFile(page, 'note.md', text)
	await page.waitForFunction(text => document.querySelector('.cm-content')?.cmTile.root.view.state.doc.toString() === text, text)
}
const source = page => page.locator('.cm-content').evaluate(el => el.cmTile.root.view.state.doc.toString())
const restore = async page => {
	await page.reload()
	await page.getByRole('button', { name: '继续编辑 note.md', exact: true }).click()
}
try {
	for (const platform of ['Win32', 'Linux x86_64', 'MacIntel']) {
		const context = await browser.newContext()
		await context.addInitScript(platform => Object.defineProperty(navigator, 'platform', { get: () => platform }), platform)
		const page = await open(context)
		await load(page, 'first')
		const body = page.locator('.cm-content')
		await body.click()
		await page.keyboard.press('End')
		await page.keyboard.type(' second')
		const before = await source(page)
		const mod = platform === 'MacIntel' ? 'Meta' : 'Control'
		await page.keyboard.press(mod + '+z')
		assert.notEqual(await source(page), before)
		await page.keyboard.press(mod + '+Shift+z')
		assert.equal(await source(page), before)
		await page.keyboard.press(mod + '+Shift+z')
		assert.equal(await source(page), before, 'An empty redo stack must not trigger native undo')
		await chooseMarkdownAction(page, '清空')
		await body.focus()
		await page.keyboard.press(mod + '+z')
		assert.equal(await source(page), before)
		await page.keyboard.press(platform === 'MacIntel' ? 'Meta+Shift+z' : 'Control+y')
		assert.equal(await source(page), '')
		await context.close()
	}

	for (const previous of [false, true]) {
		const context = await browser.newContext()
		await context.addInitScript(() => {
			window.showOpenFilePicker = async () => [await (await navigator.storage.getDirectory()).getFileHandle('note.md')]
		})
		const page = await open(context)
		const doc = 'Original\n\n| A | B |\n|---|---|\n\n$$\nx\n$$\n\nEND'
		const diskText = '\uFEFF' + doc.replaceAll('\n', '\r\n')
		await page.evaluate(async text => {
			const file = await (await navigator.storage.getDirectory()).getFileHandle('note.md', {create:true})
			const writer = await file.createWritable()
			await writer.write(text)
			await writer.close()
		}, diskText)
		await openFromShelf(page)
		await page.getByText('END', { exact: true }).click()
		await page.keyboard.press('End')
		if (previous) {
			await page.keyboard.type(' OLD')
			await waitForDraft(page, row => row.text.endsWith(' OLD'))
		}
		// Force the last IDB write to fail. Recovery must use the exit backup,
		// even on the first edit before there is a durable IndexedDB baseline.
		await page.evaluate(failDraftWrites)
		await page.keyboard.type(' NEW-TAIL')
		await page.getByRole('alert').filter({ hasText: '最新修改尚未备份' }).waitFor()
		const expected = await source(page)
		await restore(page)
		await page.waitForFunction(text => document.querySelector('.cm-content')?.cmTile.root.view.state.doc.toString() === text, expected)
		const expectedBytes = '\uFEFF' + expected.replaceAll('\n', '\r\n')
		assert.equal(await downloadMarkdown(page), expectedBytes)
		const onDisk = () => page.evaluate(async () => {
			const file = await (await navigator.storage.getDirectory()).getFileHandle('note.md')
			return new TextDecoder('utf-8', {ignoreBOM:true}).decode(await (await file.getFile()).arrayBuffer())
		})
		if (!previous) await page.getByRole('button', { name:'重新关联原文件' }).click()
		assert.equal(await onDisk(), diskText)
		await chooseMarkdownAction(page, '保存原文件')
		await page.getByText('已保存到原文件', { exact:true }).waitFor()
		assert.equal(await onDisk(), expectedBytes)
		await context.close()
	}

	const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] })
	const page = await open(context)
	await load(page, '---\ntitle: Example\n---\n\n## Heading\n\nEnd')
	await page.getByText('End', { exact: true }).click()
	assert.equal(await page.locator('.cm-content h2').count(), 1)
	assert.equal(await page.locator('.cm-content h2').innerText(), 'Heading')
	assert.equal(await page.locator('.cm-content h2').evaluate(el => getComputedStyle(el, '::before').content), '"## "')
	const doc = 'before\n\n| HELLO | B |\n|---|---|\n| C | D |\ntrailing text\n\nafter'
	await load(page, doc)
	const cell = page.locator('.md-cell').first()
	for (const paragraph of ['before', 'after']) {
		await cell.click()
		const a = await cell.boundingBox(), b = await page.getByText(paragraph, { exact: true }).boundingBox()
		await page.mouse.move(a.x + 2, a.y + a.height / 2)
		await page.mouse.down()
		await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 20 })
		await page.mouse.up()
		const range = await page.locator('.cm-content').evaluate(el => {
			const { from, to } = el.cmTile.root.view.state.selection.main
			return { from, to }
		})
		assert.ok(range.from < doc.indexOf('HELLO') || range.to > doc.indexOf('after'))
		await page.keyboard.press('ControlOrMeta+c')
		assert.equal(await page.evaluate(() => navigator.clipboard.readText()), doc.slice(range.from, range.to))
		await page.keyboard.press('Backspace')
		assert.equal(await source(page), doc.slice(0, range.from) + doc.slice(range.to))
		await page.keyboard.press('ControlOrMeta+z')
		assert.equal(await source(page), doc)
	}
	await cell.click()
	await page.getByRole('button', { name: '删除表格' }).click()
	await page.getByRole('button', { name: '保留文字并删表' }).click()
	assert.equal(await source(page), 'before\n\ntrailing text\n\nafter')
	await page.keyboard.press('ControlOrMeta+z')
	assert.equal(await source(page), doc)
	await context.close()
	console.log('Passed redo, failed-write recovery, table drag/copy/delete/undo and trailing text preservation')
} finally {
	await browser.close()
}
