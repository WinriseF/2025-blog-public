// Run against next dev or next start. All writable files live in an isolated browser context.
import assert from 'node:assert/strict'
import { dropMarkdown, openFromShelf, chooseMarkdownAction, selectMarkdownFile, downloadMarkdown } from './toolbar.mjs'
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
async function load(name, content, p = page) {
	await selectMarkdownFile(p, name + '.md', content)
	await p.getByRole('textbox', { name: 'Markdown 正文', exact: true }).getByText(name, { exact: true }).first().waitFor()
}
const download = (p = page) => downloadMarkdown(p)
try {
	await page.goto(baseUrl + '/toolbox')
	await page.locator('a[href="/toolbox/markdown"]').first().click()
	await button('新建文档').click()
	await editor.waitFor()
	assert.equal(await button('选择').count(), 0)
	page.on('dialog', d => d.accept())
	const picture = '![x](tiny.svg)'
	await page.route('**/tiny.svg', route => route.fulfill({
		contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>'
	}))
	for (const separator of [' ', '\n', '  \n', '\n\n']) {
		const doc = '<div align="center">\n\n# 图片位置\n\n' + picture + separator + picture + '\n\n</div>\n\n正文'
		await load('图片位置', doc)
		await page.waitForFunction(expected => document.querySelector('.cm-content').cmTile.root.view.state.doc.toString() === expected, doc)
		const aligned = editor.locator('div[align="center"]')
		const images = aligned.locator('img[alt="x"]')
		await images.nth(1).waitFor()
		const sameRow = () => images.evaluateAll(items => items[0].getBoundingClientRect().top === items[1].getBoundingClientRect().top)
		const inline = separator === ' ' || separator === '\n'
		assert.equal(await sameRow(), inline)
		if (inline) {
			await images.first().click()
			assert.equal(await sameRow(), true)
		}
		assert.equal(await download(), doc)
	}
	await page.unroute('**/tiny.svg')
	const stats = page.getByLabel('文档统计', { exact: true })
	await load('统计', '\uFEFF# 统计\n\nHello 世界 🌙')
	const values = mobile ? stats.getByRole('region', { name: '文档信息' }) : stats
	if (mobile) await button('文档信息').click()
	await values.getByText('行数 1/3', { exact: true }).waitFor()
	await editor.getByText('Hello 世界 🌙', { exact: true }).click()
	if (mobile) await button('文档信息').click()
	await values.getByText('行数 3/3', { exact: true }).waitFor()
	await values.getByText('字数 5', { exact: true }).waitFor()
	await values.getByText('字符数 16', { exact: true }).waitFor()
	await values.getByText('UTF-8 BOM', { exact: true }).waitFor()
	assert.ok(await stats.evaluate(el => {
		const rect = el.getBoundingClientRect()
		return getComputedStyle(el).position === 'fixed' && Math.abs(rect.bottom - innerHeight) < 1 && Math.abs(rect.right - innerWidth) < 1 && rect.width < innerWidth
	}))
	await chooseMarkdownAction(page, '清空')
	if (mobile) await button('文档信息').click()
	await values.getByText('行数 1/1', { exact: true }).waitFor()
	await values.getByText('字数 0', { exact: true }).waitFor()
	await values.getByText('字符数 0', { exact: true }).waitFor()
	if (mobile) await button('文档信息').click()
	await editor.focus()
	await page.keyboard.insertText('中文 hello')
	if (mobile) await button('文档信息').click()
	await values.getByText('字数 3', { exact: true }).waitFor()
	await values.getByText('字符数 8', { exact: true }).waitFor()

	await load('新建代码', '# 新建代码\n\n')
	await editor.locator('.cm-line').last().click()
	await page.keyboard.type('```')
	await editor.getByText('```', { exact: true }).waitFor()
	assert.equal(await editor.locator('.code-block-wrapper').count(), 0)
	await page.keyboard.type('java')
	await editor.getByText('```java', { exact: true }).waitFor()
	assert.equal(await editor.locator('.code-block-wrapper').count(), 0)
	await editor.press('Enter')
	await editor.getByRole('textbox', { name: '代码块语言' }).waitFor()
	assert.equal(await editor.getByRole('textbox', { name: '代码块语言' }).inputValue(), 'java')
	await page.keyboard.insertText('int n = 1;')
	assert.equal(await download(), '# 新建代码\n\n```java\nint n = 1;\n```')

	const middle = '# 中间插入\n\n前文\n\n**后文**\n\n## 后续标题\n\n```python\nprint(1)\n```'
	await load('中间插入', middle)
	await editor.getByText('前文', { exact: true }).click()
	await editor.press('End')
	await editor.press('ArrowDown')
	await page.keyboard.type('```java')
	await editor.getByText('```java', { exact: true }).waitFor()
	await editor.locator('strong').getByText('后文', { exact: true }).waitFor()
	await editor.locator('h2').getByText('后续标题', { exact: true }).waitFor()
	assert.equal(await editor.locator('.code-block-wrapper').count(), 1)
	await editor.press('Enter')
	await editor.getByRole('textbox', { name: '代码块语言' }).waitFor()
	assert.equal(await editor.getByRole('textbox', { name: '代码块语言' }).inputValue(), 'java')
	assert.equal(await editor.locator('.code-block-wrapper').count(), 2)
	await editor.locator('strong').getByText('后文', { exact: true }).waitFor()
	await editor.press('Backspace')
	await editor.locator('strong').getByText('后文', { exact: true }).waitFor()
	assert.equal(await editor.locator('.code-block-wrapper').count(), 1)
	assert.equal(await download(), middle)
	await editor.focus()
	await editor.press('ControlOrMeta+z')
	await editor.getByRole('textbox', { name: '代码块语言' }).waitFor()
	assert.equal(await editor.locator('.code-block-wrapper').count(), 2)
	await editor.press('ControlOrMeta+z')
	await editor.getByText('```java', { exact: true }).waitFor()
	assert.equal(await editor.locator('.code-block-wrapper').count(), 1)
	await editor.locator('strong').getByText('后文', { exact: true }).waitFor()
	await editor.press('ControlOrMeta+Shift+z')
	await editor.getByRole('textbox', { name: '代码块语言' }).waitFor()
	await page.keyboard.insertText('int n = 2;')
	const withCode = middle.replace('前文\n\n', '前文\n```java\nint n = 2;\n```\n')
	assert.equal(await download(), withCode)
	await editor.locator('.code-block-wrapper').first().locator('.cm-line').nth(1).click()
	await editor.press('Home')
	await editor.press('Backspace')
	assert.equal(await download(), withCode)
	await editor.locator('.code-block-wrapper').first().locator('.cm-line').nth(1).click()
	await editor.press('Home')
	await editor.press('Shift+End')
	await editor.press('Backspace')
	await editor.press('Backspace')
	assert.equal(await download(), middle)
	await editor.getByText('前文', { exact: true }).click()
	await editor.press('End')
	await editor.press('ArrowDown')
	await page.keyboard.type('```')
	await editor.press('Enter')
	assert.equal(await editor.locator('.code-block-wrapper').count(), 2)
	await editor.press('Delete')
	assert.equal(await download(), middle)

	const fenced = '# 围栏粘贴\n\n```md\n内容\n```\n\n**块外正文**'
	await load('围栏粘贴', fenced)
	await editor.getByText('内容', { exact: true }).click()
	await editor.press('End')
	await page.keyboard.insertText('\n```\n示例')
	await editor.locator('strong').getByText('块外正文', {exact:true}).waitFor()
	assert.equal(await download(), '# 围栏粘贴\n\n````md\n内容\n```\n示例\n````\n\n**块外正文**')

	const mathMiddle = '# 公式编辑\n\n前文\n\n**后文**\n\n## 后续标题\n\n$$\nz^2\n$$'
	await load('公式编辑', mathMiddle)
	const formulas = editor.locator('.md-formula math')
	await formulas.waitFor()
	await editor.getByText('前文', { exact: true }).click()
	await editor.press('End')
	await editor.press('ArrowDown')
	await page.keyboard.type('$$')
	await editor.getByText('$$', { exact: true }).waitFor()
	await editor.locator('strong').getByText('后文', { exact: true }).waitFor()
	await editor.locator('h2').getByText('后续标题', { exact: true }).waitFor()
	assert.equal(await formulas.count(), 1)
	await editor.press('Enter')
	await editor.locator('strong').getByText('后文', { exact: true }).waitFor()
	await editor.getByRole('textbox', {name:'公式正文'}).press('Backspace')
	assert.equal(await download(), mathMiddle)
	await editor.getByText('前文', { exact: true }).click()
	await editor.press('End')
	await editor.press('ArrowDown')
	await page.keyboard.type('$$')
	await editor.press('Enter')
	await editor.getByRole('textbox', {name:'公式正文'}).fill('x^2')
	await editor.getByText('后文', { exact: true }).click()
	await formulas.nth(1).waitFor()
	assert.equal(await download(), mathMiddle.replace('前文\n\n', () => '前文\n$$\nx^2\n$$\n'))
	await load('未闭合公式', '# 未闭合公式\n\n$$\n\n**后文**\n\n## 后续标题')
	await editor.locator('strong').getByText('后文', { exact: true }).waitFor()
	await editor.locator('h2').getByText('后续标题', { exact: true }).waitFor()

	const pairedMath = '# 公式边界\n\n$$\nx^2\n$$\n\n**中间正文**\n\n## 中间标题\n\n$$\ny^2\n$$'
	const tex = editor.getByRole('textbox', {name: '公式正文'})
	await load('公式边界', pairedMath)
	await formulas.first().click()
	assert.equal(await tex.inputValue(), 'x^2')
	await tex.fill('discard')
	await tex.press('Escape')
	assert.equal(await download(), pairedMath)
	await formulas.first().click()
	await button('解除公式格式').click()
	await editor.locator('h2').getByText('中间标题', { exact: true }).waitFor()
	assert.equal(await download(), pairedMath.replace('$$\nx^2\n$$', 'x^2'))
	await editor.focus()
	await editor.press('ControlOrMeta+z')
	await formulas.nth(1).waitFor()
	assert.equal(await download(), pairedMath)

	// Separate context also isolates Chrome's successive-download throttling.
	const mathContext = await browser.newContext({ viewport: { width: mobile ? 390 : 1200, height: 850 }, hasTouch: mobile, isMobile: mobile })
	mathContext.on('weberror', event => errors.push(event.error().message))
	try {
		const p = await mathContext.newPage()
		p.on('dialog', d => d.accept())
		await p.goto(baseUrl + '/toolbox/markdown')
		const body = p.getByRole('textbox', { name: 'Markdown 正文', exact: true })
		const blocks = body.locator('.md-formula math')
		await button('新建文档', p).click()
		await body.waitFor()
		const lastLineMath = '# 末行未闭合\n\n普通正文\n\n$$'
		await load('末行未闭合', lastLineMath, p)
		await body.getByText('$$', { exact: true }).waitFor()
		assert.equal(await download(p), lastLineMath)
		await body.getByText('$$', { exact: true }).click()
		await body.press('End')
		await body.press('Enter')
		await body.getByRole('textbox', {name:'公式正文'}).fill('x^2')
		assert.equal(await download(p), lastLineMath + '\nx^2\n$$')

		for (const tail of ['', '\n\n末尾正文']) {
			const source = pairedMath + tail
			await load('公式边界', source, p)
			await blocks.first().click()
			const field = body.getByRole('textbox', {name:'公式正文'})
			await field.fill('y+1')
			const [file] = await Promise.all([p.waitForEvent('download'), field.press('ControlOrMeta+s')])
			assert.equal(readFileSync(await file.path(), 'utf8'), source.replace('x^2', 'y+1'))
			await body.locator('h2').getByText('中间标题', {exact:true}).waitFor()
			await body.focus()
			await body.press('ControlOrMeta+z')
			assert.equal(await download(p), source)
			await body.focus()
			await body.press('ControlOrMeta+Shift+z')
			assert.equal(await download(p), source.replace('x^2', 'y+1'))
		}
	} finally {
		await mathContext.close()
	}

	const longDocument = '# 全文搜索\n\n' + Array.from({length: 150}, (_, i) =>
		i === 80 || i === 125 ? 'SearchTargetMid' : '记录 ' + i).join('\n\n')
	await load('全文搜索', longDocument)
	assert.equal(await editor.getByText('SearchTargetMid', { exact: true }).count(), 0)
	await page.keyboard.press('ControlOrMeta+f')
	const searchInput = page.getByRole('searchbox', { name: '搜索文档' })
	await searchInput.waitFor()
	const checkSearchLayout = async () => {
		assert.ok(await page.locator('.md-search').evaluate(el => {
			const rect = el.getBoundingClientRect()
			return getComputedStyle(el.closest('.md-search-host')).position === 'fixed' &&
				rect.top >= 0 && rect.top <= 32 && innerWidth - rect.right >= 0 && innerWidth - rect.right <= 32 &&
				rect.left >= 0 && rect.width <= 400 && rect.width < innerWidth && rect.height < 80
		}), 'Search must remain a compact floating panel at the top right')
	}
	await checkSearchLayout()
	await searchInput.fill('SearchTargetMid')
	await page.waitForFunction(() => document.querySelector('.md-search output')?.textContent === '1/2')
	await editor.locator('.cm-searchMatch-selected').getByText('SearchTargetMid', {exact:true}).waitFor()
	await button('下一个结果').click()
	await page.waitForFunction(() => document.querySelector('.md-search output')?.textContent === '2/2')
	await checkSearchLayout()
	await button('上一个结果').click()
	await page.waitForFunction(() => document.querySelector('.md-search output')?.textContent === '1/2')
	await searchInput.press('Escape')
	await searchInput.waitFor({state:'hidden'})
	await editor.focus()
	const [shortcutDownload] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('ControlOrMeta+s')])
	assert.equal(readFileSync(await shortcutDownload.path(), 'utf8'), longDocument)

	const replaceSource = '# 替换测试\n\n原值 A\n\n原值 B\n\n**原值 C**'
	await load('替换测试', replaceSource)
	await page.keyboard.press('ControlOrMeta+f')
	await searchInput.waitFor()
	const replaceInput = page.getByRole('textbox', { name: '替换为' })
	await replaceInput.waitFor({ state: 'hidden' })
	await button('展开替换').click()
	await replaceInput.waitFor()
	const checkReplaceLayout = async () => {
		assert.ok(await page.locator('.md-search').evaluate(el => {
			const r = el.getBoundingClientRect()
			const [search, replacement] = Array.from(el.querySelectorAll('input'), input => input.getBoundingClientRect())
			return r.width <= 400 && r.width < innerWidth && r.height < 130 && r.top <= 32 && innerWidth - r.right <= 32 && r.left >= 0 &&
				Math.abs(search.left - replacement.left) < 1 && Math.abs(search.right - replacement.right) < 1 &&
				Math.abs(search.height - replacement.height) < 1
		}), 'Search and replace fields must have matching edges and height')
	}
	await checkReplaceLayout()
	await searchInput.fill('原值')
	await page.waitForFunction(() => document.querySelector('.md-search output')?.textContent === '1/3')
	await checkReplaceLayout()
	await replaceInput.fill('新值')
	await button('替换当前匹配').click()
	await page.waitForFunction(() => document.querySelector('.md-search output')?.textContent === '1/2')
	assert.equal(await download(), replaceSource.replace('原值', '新值'))
	await replaceInput.fill('')
	await button('全部替换').click()
	await page.waitForFunction(() => document.querySelector('.md-search output')?.textContent === '0/0')
	assert.equal((await editor.innerText()).includes('原值'), false)
	await page.keyboard.press('ControlOrMeta+z')
	assert.equal(await download(), replaceSource.replace('原值', '新值'))
	await button('收起替换').click()
	await replaceInput.waitFor({ state: 'hidden' })
	await checkSearchLayout()
	await page.keyboard.press('ControlOrMeta+Alt+f')
	await replaceInput.waitFor()
	await replaceInput.press('Escape')
	await searchInput.waitFor({ state: 'hidden' })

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
	await button('继续编辑 混排.md').waitFor()
	await page.goBack()
	await page.waitForURL('**/toolbox')
	await page.goForward()
	await button('继续编辑 混排.md').click()
	await editor.getByText('混排', { exact: true }).waitFor()
	assert.equal(await download(), edited)
	await page.getByText('未保存', { exact: true }).waitFor()

	const table = '# 表格\n\n表格前的正文\n| 甲 | 乙 |\n|---|---|\n| ==高峰== | 初值 |'
	await load('表格', table)
	assert.equal(await editor.locator('td mark').innerText(), '高峰')
	const grid = editor.locator('.md-table')
	if (mobile) await grid.locator('.md-cell').first().focus()
	else await grid.hover()
	const tools = await grid.getByRole('toolbar').boundingBox()
	const paragraph = await editor.getByText('表格前的正文', { exact: true }).boundingBox()
	const header = await grid.locator('thead').boundingBox()
	assert.ok(tools && paragraph && header && tools.y >= paragraph.y + paragraph.height - 1 &&
		tools.y + tools.height <= header.y + 1, 'Table controls must fit between the preceding paragraph and the header')
	await page.keyboard.press('ControlOrMeta+f')
	await searchInput.fill('初值')
	await editor.locator('td.md-cell-match').getByText('初值', {exact:true}).waitFor()
	await button('展开替换').click()
	await replaceInput.fill('|')
	await button('全部替换').click()
	await page.getByText('匹配包含块分隔符，请调整搜索范围').waitFor()
	await replaceInput.fill('新值')
	await button('全部替换').click()
	await editor.locator('td').getByText('新值', {exact:true}).waitFor()
	await page.keyboard.press('ControlOrMeta+z')
	await editor.locator('td').getByText('初值', {exact:true}).waitFor()
	await searchInput.press('Escape')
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

	const imageData = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"/>')
	const references = '# 文末引用\n\n[宣言原文][宣言]\n\n[![使用率][图]](#结果)\n\n' +
		'观测记录\n\n'.repeat(160) + '## 结果\n\n[宣言]: https://example.com/manifesto\n[图]: ' + imageData
	await load('文末引用', references)
	await editor.locator('a[data-link="https://example.com/manifesto"]').waitFor()
	await page.waitForFunction(() => document.querySelector('a[data-link="#结果"] img[alt="使用率"]')?.naturalWidth === 20)
	assert.equal(await download(), references)

	const headings = '# 锚点\n\n[去结论](#data)\n\n## Data\n\n' + '中间记录\n\n'.repeat(25) + '## 真正目标 {#data}'
	await load('锚点', headings)
	await button('目录').click()
	const outline = page.getByRole('region', { name: '目录', exact: true })
	await outline.getByRole('button', { name: '真正目标', exact: true }).waitFor()
	assert.equal(await outline.getByRole('searchbox').count(), 0)
	assert.equal(await outline.getByText('目录', { exact: true }).count(), 0)
	await button('目录').click()
	const link = editor.locator('a[data-link="#data"]')
	if (mobile) await link.tap()
	else await link.click()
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

	// A collapsed disclosure can put the edited fence more than 150 source lines
	// from the start of the rendered window, even though both fit on screen.
	const folded = ['折叠区域输入', '', '<details><summary>折叠示例</summary>', '',
		...Array(180).fill('示例正文'), '', '</details>', '', '```', 'probe', '```', ''].join('\n')
	await load('折叠区域输入', folded)
	await editor.evaluate(root => {
		const view = root.cmTile.root.view
		view.dispatch({ selection: { anchor: view.state.doc.line(view.state.doc.lines - 2).to }, scrollIntoView: true })
		view.focus()
	})
	await editor.locator('summary').filter({ hasText: '折叠示例' }).waitFor()
	const codeRow = editor.locator('.code-block-wrapper .cm-line').filter({ hasText: 'probe' })
	await codeRow.waitFor()
	const typingRow = await codeRow.elementHandle(), summary = await editor.locator('summary').elementHandle()
	await page.keyboard.type('word')
	await page.keyboard.insertText('中文')
	await page.waitForFunction(() => {
		const view = document.querySelector('.cm-content').cmTile.root.view
		return view.state.values.some(f => f?.context?.parser && f.tree.length >= view.viewport.to)
	})
	assert.ok(await typingRow.evaluate(el => el.isConnected && el.textContent === 'probeword中文'))
	assert.ok(await summary.evaluate(el => el.isConnected))

	if (!mobile) {
		await page.evaluate(async () => {
			const root = await navigator.storage.getDirectory()
			for (const [folder, name, content] of [['A', 'index.md', '# 入口\n\n[第二章](chapter2.md#end)\n\n```python\nprint(1)\n```\n\n$$\nx^2\n$$\n\n![正文图](fig.svg)\n\n| 图片 |\n|---|\n| ![表格图](fig.svg) |\n\n<details open><summary>插图</summary>\n\n![折叠图](fig.svg)\n\n</details>'], ['A','chapter2.md','# 甲目录\n\n## 本章结尾 {#end}'], ['A', 'fig.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="8"/>'], ['A', 'notes.txt', '纯文本'], ['A', 'image.png', '非 Markdown'], ['B','chapter2.md','# 乙目录']]) {
				const dir = await root.getDirectoryHandle(folder, { create: true })
				const f = await dir.getFileHandle(name, { create: true }), w = await f.createWritable()
				await w.write(content); await w.close()
			}
		})
		await openFromShelf(page, '打开文件夹')
		await button('继续阅读 chapter2.md').waitFor()
		assert.equal(await button('浏览文件').count(), 0)
		assert.equal(await button('继续阅读 notes.txt').count(), 0)
		assert.equal(await button('继续阅读 image.png').count(), 0)
		await button('继续阅读 index.md').click()
		await editor.getByText('入口', { exact:true }).waitFor()
		await button('浏览文件').click()
		await fileBrowser.waitFor()
		assert.equal(await button('浏览文件').getAttribute('aria-expanded'), 'true')
		assert.equal(await page.locator('dialog:modal').count(), 0)
		assert.ok(await fileBrowser.evaluate(el => {
			const trigger = el.parentElement.querySelector('button[aria-controls]')
			const panel = el.getBoundingClientRect(), anchor = trigger.getBoundingClientRect()
			return Math.abs(panel.right - anchor.right) < 2 && panel.left >= 0 && panel.right <= innerWidth && panel.top >= anchor.bottom && panel.top - anchor.bottom < 16 && panel.width <= 260
		}))
		await fileBrowser.getByRole('button', { name:'index.md', exact:true }).waitFor()
		assert.equal(await fileBrowser.getByRole('checkbox').count(), 0)
		assert.equal(await fileBrowser.getByRole('button', { name:'notes.txt', exact:true }).count(), 0)
		assert.equal(await fileBrowser.getByRole('button', { name:'image.png', exact:true }).count(), 0)
		await button('浏览文件').click()
		await fileBrowser.waitFor({ state: 'hidden' })
		const localImages = editor.locator('img[alt$="图"]')
		await page.waitForFunction(() => {
			const images = [...document.querySelectorAll('.cm-content img[alt$="图"]')]
			return images.length === 3 && images.every(img => img.src.startsWith('blob:') && img.naturalWidth === 12)
		})
		const urls = await localImages.evaluateAll(images => images.map(img => img.src))
		await button('原文').click()
		await page.waitForFunction(async urls => {
			for (const url of urls) {
				try { await fetch(url); return false } catch { /* The old object URL was released. */ }
			}
			return true
		}, urls)
		await button('排版').click()
		await page.locator('.md-live[data-mode="formatted"]').waitFor()
		await editor.blur()
		await editor.getByText('入口', { exact:true }).click()
		await editor.press('End')
		await page.keyboard.insertText('快捷保存')
		await page.getByText('未保存', { exact:true }).waitFor()
		await page.keyboard.press('ControlOrMeta+s')
		await page.getByText('未保存', { exact:true }).waitFor({state:'hidden'})
		assert.ok(await page.evaluate(async () => {
			const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('A')
			return (await (await (await dir.getFileHandle('index.md')).getFile()).text()).includes('快捷保存')
		}))
		const rename = async (from, to) => {
			await button(from).click()
			const input = page.getByRole('textbox', { name: '文件名', exact: true })
			await input.fill(to)
			await input.press('Enter')
		}
		await rename('index.md', 'chapter2.md')
		await page.getByText('目录中已有同名文件', { exact: true }).waitFor()
		await rename('index.md', '重命名.md')
		await page.getByRole('heading', { name: '重命名.md', exact: true }).waitFor()
		await page.reload()
		await button('继续阅读 重命名.md').click()
		await editor.getByText('入口快捷保存', { exact: true }).waitFor()
		await rename('重命名.md', 'index.md')
		await page.getByRole('heading', { name: 'index.md', exact: true }).waitFor()

		await editor.locator('.code-block-wrapper .cm-line').nth(1).click()
		await editor.getByRole('textbox', { name: '代码块语言' }).fill('java')
		await page.keyboard.press('ControlOrMeta+s')
		await page.waitForFunction(async () => {
			const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('A')
			return (await (await (await dir.getFileHandle('index.md')).getFile()).text()).includes('```java\nprint(1)')
		})
		await page.getByText('未保存', { exact: true }).waitFor({ state: 'hidden' })
		await editor.getByRole('button', {name:'编辑公式'}).click()
		await tex.dispatchEvent('compositionstart')
		await tex.fill('草稿')
		await tex.press('ControlOrMeta+s')
		assert.ok(await tex.isVisible())
		await tex.fill('中文')
		await tex.dispatchEvent('compositionend', {data:'中文'})
		await page.waitForFunction(async () => {
			const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('A')
			return (await (await (await dir.getFileHandle('index.md')).getFile()).text()).includes('$$\n中文\n$$')
		})
		await dropMarkdown(page, { directory: 'B' })
		await fileBrowser.waitFor()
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
		await chooseMarkdownAction(page, '刷新')
		await editor.getByText('磁盘新版本', { exact:true }).waitFor()

		assert.equal(await page.getByText('已记住：B', { exact: true }).count(), 0)
		assert.equal(await button('选择').count(), 0)
		const other = await context.newPage()
		await other.goto(baseUrl + '/toolbox/markdown')
		await button('新建文档', other).click()
		for (const [p, mark] of [[page,'甲'],[other,'乙']]) {
			await openFromShelf(p)
			await p.getByRole('textbox', { name:'Markdown 正文', exact:true }).getByText('入口快捷保存', { exact:true }).click()
			await p.keyboard.insertText(mark)
			await p.getByText('未保存', { exact:true }).waitFor()
		}
		// Only observe notifications from the concurrent saves below.
		await page.locator('[data-sonner-toast]').filter({ hasText: '已保存到原文件' }).first().waitFor({ state: 'hidden' })
		await Promise.all([page,other].map(p => chooseMarkdownAction(p, '保存原文件')))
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
