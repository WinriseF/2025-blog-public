// Run against next dev or next start. All writable files live in an isolated browser context.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium, webkit, baseUrl } from '../database/browser-helpers.mjs'

const mobile = process.env.MARKDOWN_TEST_BROWSER === 'webkit'
const browser = await (mobile ? webkit.launch() : chromium.launch({ channel: 'chrome' }))
const context = await browser.newContext({ viewport: { width: mobile ? 390 : 1200, height: 850 }, hasTouch: mobile, isMobile: mobile })
await context.addInitScript(() => {
	window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(window.fixtureFolder || 'A')
	window.showOpenFilePicker = async () => [await (await (await navigator.storage.getDirectory()).getDirectoryHandle('A')).getFileHandle('index.md')]
})
const page = await context.newPage()
const fileBrowser = page.getByRole('region', { name: '浏览本地文件', exact: true })
const errors = []
context.on('weberror', event => errors.push(event.error().message))
const editor = page.getByRole('textbox', { name: 'Markdown 正文', exact: true })
const button = (name, p = page) => p.getByRole('button', { name, exact: true })
async function choose(name, p = page) {
	await button('选择', p).click()
	await button(name, p).click()
}
async function load(name, content) {
	await page.getByLabel('选择文件', { exact: true }).setInputFiles({ name: name + '.md', mimeType: 'text/markdown', buffer: Buffer.from(content) })
	await editor.getByText(name, { exact: true }).first().waitFor()
}
async function download() {
	const [file] = await Promise.all([page.waitForEvent('download'), button('下载').click()])
	return readFileSync(await file.path(), 'utf8')
}
try {
	await page.goto(baseUrl + '/toolbox')
	await page.locator('a[href="/toolbox/markdown"]').first().click()
	await editor.waitFor()
	await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => !b.disabled && b.textContent.trim() === '选择'))
	page.on('dialog', d => d.accept())
	const stats = page.getByLabel('文档统计', { exact: true })
	await load('统计', '\uFEFF# 统计\n\nHello 世界 🌙')
	await stats.getByText('行数 3', { exact: true }).waitFor()
	await stats.getByText('字数 5', { exact: true }).waitFor()
	await stats.getByText('字符数 16', { exact: true }).waitFor()
	await stats.getByText('UTF-8 BOM', { exact: true }).waitFor()
	assert.ok(await stats.evaluate(el => {
		const rect = el.getBoundingClientRect()
		return getComputedStyle(el).position === 'fixed' && Math.abs(rect.bottom - innerHeight) < 1 && Math.abs(rect.right - innerWidth) < 1 && rect.width < innerWidth
	}))
	await button('清空').click()
	await stats.getByText('行数 1', { exact: true }).waitFor()
	await stats.getByText('字数 0', { exact: true }).waitFor()
	await stats.getByText('字符数 0', { exact: true }).waitFor()
	await editor.focus()
	await page.keyboard.insertText('中文 hello')
	await stats.getByText('字数 3', { exact: true }).waitFor()
	await stats.getByText('字符数 8', { exact: true }).waitFor()

	await load('代码块', '# 代码块\n\n```python\nprint("hello")\n```\n\n普通正文\n\n```js\nlet n = 1\n```')
	const language = editor.getByRole('textbox', { name: '代码块语言' })
	const blocks = editor.locator('.code-block-wrapper')
	assert.equal(await language.count(), 0)
	await blocks.first().locator('.cm-line').nth(1).click()
	await language.waitFor()
	assert.equal(await language.inputValue(), 'python')
	await blocks.last().locator('.cm-line').nth(1).click()
	await language.waitFor()
	assert.equal(await language.inputValue(), 'js')
	await editor.getByText('普通正文', { exact: true }).click()
	await language.waitFor({ state: 'hidden' })

	const html = '# 混排\n\n前半句，按 <kbd>Enter</kbd> 确认，最后填写末尾备注。'
	await load('混排', html)
	assert.equal(await editor.locator('kbd').innerText(), 'Enter')
	const row = editor.locator('.cm-line').filter({ hasText: '末尾备注' })
	const point = await row.evaluate(el => {
		const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
		while (walker.nextNode()) {
			const t = walker.currentNode, i = t.textContent.indexOf('备注')
			if (i < 0) continue
			const r = document.createRange()
			r.setStart(t, i); r.setEnd(t, i + 1)
			const b = r.getBoundingClientRect()
			return { x: b.left + 1, y: b.top + b.height / 2 }
		}
	})
	await page.mouse.click(point.x, point.y)
	await page.keyboard.insertText('甲')
	const edited = html.replace('备注', '甲备注')
	assert.equal(await download(), edited)
	await page.goBack()
	await page.waitForURL('**/toolbox')
	await page.goForward()
	await editor.getByText('混排', { exact: true }).waitFor()
	assert.equal(await download(), edited)
	await page.getByText('未保存', { exact: true }).waitFor()

	const table = '# 表格\n\n| 甲 | 乙 |\n|---|---|\n| ==高峰== | 初值 |'
	await load('表格', table)
	assert.equal(await editor.locator('td mark').innerText(), '高峰')
	const cell = editor.locator('tbody .md-cell').last()
	await cell.click()
	await page.keyboard.press('ControlOrMeta+a')
	await page.keyboard.insertText('`A\\|B`')
	await page.keyboard.press('Escape')
	await page.keyboard.insertText('表格后')
	await editor.blur()
	assert.equal(await cell.locator('code').innerText(), 'A\\|B')
	assert.equal(await download(), table.replace('初值', '`A' + '\\'.repeat(3) + '|B`') + '\n\n表格后')
	await editor.getByText('表格后', { exact: true }).waitFor()

	const headings = '# 锚点\n\n[去结论](#data)\n\n## Data\n\n' + '中间记录\n\n'.repeat(25) + '## 真正目标 {#data}'
	await load('锚点', headings)
	const link = editor.locator('a[data-link="#data"]')
	if (mobile) {
		await link.tap()
		await button('打开链接').tap()
	} else await link.click({ modifiers: ['ControlOrMeta'] })
	await page.waitForFunction(() => getSelection()?.focusNode?.parentElement?.closest('h2')?.id === 'data')
	assert.ok(await stats.evaluate(el => Math.abs(el.getBoundingClientRect().bottom - innerHeight) < 1))

	const mixed = '# 原样下载\r\n\r\n甲\n乙\r丙'
	await load('原样下载', mixed)
	assert.equal(await download(), mixed)
	const line = '|' + Array(8).fill('值').join('|') + '|'
	await load('大表', '# 大表\n\n' + line + '\n|' + '---|'.repeat(8) + '\n' + Array(200).fill(line).join('\n'))
	await editor.locator('tbody .md-cell').first().click()
	await button('调整表格').click()
	assert.equal(await editor.locator('.md-table-grid > button').count(), 60)
	await editor.getByRole('spinbutton', { name: '列' }).fill('9')
	await editor.getByRole('spinbutton', { name: '行' }).fill('205')
	await button('应用').click()
	await editor.locator('tbody tr').nth(203).waitFor({ state: 'attached', timeout: 7000 })
	assert.equal(await editor.locator('tbody tr').count(), 204)
	assert.equal(await editor.locator('thead th').count(), 9)

	if (!mobile) {
		await page.evaluate(async () => {
			const root = await navigator.storage.getDirectory()
			for (const [folder, name, content] of [['A', 'index.md', '# 入口\n\n[第二章](chapter2.md#end)'], ['A','chapter2.md','# 甲目录\n\n## 本章结尾 {#end}'], ['A', 'notes.txt', '纯文本'], ['A', 'image.png', '非 Markdown'], ['B','chapter2.md','# 乙目录']]) {
				const dir = await root.getDirectoryHandle(folder, { create: true })
				const f = await dir.getFileHandle(name, { create: true }), w = await f.createWritable()
				await w.write(content); await w.close()
			}
		})
		await choose('选择目录')
		await fileBrowser.waitFor()
		assert.equal(await button('浏览文件').getAttribute('aria-expanded'), 'true')
		assert.equal(await page.locator('dialog:modal').count(), 0)
		assert.ok(await fileBrowser.evaluate(el => {
			const trigger = el.parentElement.querySelector('button[aria-controls]')
			const panel = el.getBoundingClientRect(), anchor = trigger.getBoundingClientRect()
			return Math.abs(panel.left - anchor.left) < 2 && panel.top >= anchor.bottom && panel.top - anchor.bottom < 16 && panel.width <= 260
		}))
		await fileBrowser.getByRole('button', { name:'index.md', exact:true }).waitFor()
		assert.equal(await fileBrowser.getByRole('checkbox').count(), 0)
		assert.equal(await fileBrowser.getByRole('button', { name:'notes.txt', exact:true }).count(), 0)
		assert.equal(await fileBrowser.getByRole('button', { name:'image.png', exact:true }).count(), 0)
		await fileBrowser.getByRole('button', { name:'index.md', exact:true }).click()
		await editor.getByText('入口', { exact:true }).waitFor()
		await fileBrowser.waitFor({ state: 'hidden' })
		await page.evaluate(() => window.fixtureFolder = 'B')
		await choose('选择目录')
		await button('浏览文件').click()
		await fileBrowser.waitFor({ state: 'hidden' })
		await editor.locator('[data-link="chapter2.md#end"]').click({ modifiers:['ControlOrMeta'] })
		await editor.getByText('甲目录', { exact:true }).waitFor()
		await page.waitForFunction(() => getSelection()?.focusNode?.parentElement?.closest('h2')?.id === 'end')
		await page.evaluate(async () => {
			const a = await (await navigator.storage.getDirectory()).getDirectoryHandle('A')
			const stream = await (await a.getFileHandle('chapter2.md')).createWritable()
			await stream.write('# 磁盘新版本'); await stream.close()
		})
		await button('刷新').click()
		await editor.getByText('磁盘新版本', { exact:true }).waitFor()

		assert.equal(await page.getByText('已记住：B', { exact: true }).count(), 0)
		await choose('解绑')
		await button('选择').click()
		assert.equal(await button('解绑').count(), 0)
		await button('选择').click()
		const other = await context.newPage()
		await other.goto(baseUrl + '/toolbox/markdown')
		for (const [p, mark] of [[page,'甲'],[other,'乙']]) {
			await choose('选择文件', p)
			await p.getByRole('textbox', { name:'Markdown 正文', exact:true }).getByText('入口', { exact:true }).click()
			await p.keyboard.insertText(mark)
			await p.getByText('未保存', { exact:true }).waitFor()
		}
		await Promise.all([page,other].map(p => button('保存原文件', p).evaluate(b => b.click())))
		const outcomes = await Promise.all([page,other].map(async p => {
			const result = p.locator('[data-sonner-toast]').filter({hasText:/已保存到原文件|已被其他程序修改/})
			await result.first().waitFor()
			const success = (await result.first().textContent()).includes('已保存到原文件')
			if (!success) await p.getByText('未保存', {exact:true}).waitFor()
			return success
		}))
		assert.equal(outcomes.filter(Boolean).length, 1)
		const disk = await page.evaluate(async () => {
			const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('A')
			const handle = await dir.getFileHandle('index.md')
			return (await handle.getFile()).text()
		})
		assert.ok(disk.includes(outcomes[0] ? '甲' : '乙'))
		assert.ok(!disk.includes(outcomes[0] ? '乙' : '甲'))
	}
	assert.deepEqual(errors, [])
	console.log('Markdown release scenarios passed in ' + (mobile ? 'touch WebKit' : 'Chrome'))
} finally {
	await browser.close()
}
