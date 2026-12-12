import assert from 'node:assert/strict'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
	const page = await browser.newPage({ viewport: { width: 320, height: 820 } })
	page.setDefaultTimeout(10000)
	const errors = []
	page.on('pageerror', error => errors.push(error.message))
	page.on('dialog', dialog => dialog.accept())
	await page.addInitScript(() => {
		window.showOpenFilePicker = undefined
	})
	await page.goto(baseUrl + '/toolbox/markdown')
	const button = name => page.getByRole('button', { name, exact: true })
	const search = page.getByLabel('搜索文档', { exact: true })
	const open = async name => {
		const [picker] = await Promise.all([page.waitForEvent('filechooser'), button('打开文件').click()])
		await picker.setFiles({ name, mimeType: 'text/markdown', buffer: Buffer.from('正文') })
		await page.locator('.cm-content').waitFor()
		assert.equal(await button('选择').count(), 0)
		const back = await button('返回书架').boundingBox()
		const more = await button('更多操作').boundingBox()
		assert.ok(Math.abs(back.y - more.y) < 2)
		assert.ok(more.x + more.width <= page.viewportSize().width)
		await button('返回书架').click()
		await search.waitFor()
	}
	const original = 'Markdown-大文件测试-32MiB.md'
	await open(original)
	const bounds = () =>
		search.evaluate(input => {
			const rect = input.closest('label').parentElement.getBoundingClientRect()
			return [rect.x, rect.width]
		})
	const focused = () => search.evaluate(input => input === document.activeElement)
	for (const [theme, widths] of [
		['night', [1440, 320]],
		['noon', [901, 360]],
		['sunset', [768, 390]],
		['dawn', [641, 640]]
	]) {
		await page.evaluate(value => localStorage.setItem('blog-pinned-theme', value), theme)
		await page.reload()
		await search.waitFor()
		assert.equal(await page.evaluate(() => document.documentElement.dataset.timeTheme), theme)
		for (const width of widths) {
			await page.setViewportSize({ width, height: 820 })
			await search.click()
			assert.deepEqual(
				await search.evaluate(input => {
					const box = input.closest('label').parentElement
					return [getComputedStyle(input).outlineStyle, getComputedStyle(box).boxShadow !== 'none', box.matches(':focus-within')]
				}),
				['none', true, true]
			)
			const initial = await bounds()
			if (width <= 640) assert.equal(initial[1], width - 32)
			assert.equal(await button('新建文档').innerText(), '')
			assert.equal(await page.getByRole('group', { name: '书架视图' }).count(), 0)
			await search.fill('markdown')
			await button('继续阅读 ' + original).waitFor()
			assert.deepEqual(await bounds(), initial)
			for (const label of ['清空搜索', '新建文档']) {
				const rect = await button(label).boundingBox()
				assert.ok(rect.width >= 40 && rect.height >= 40, label)
			}
			if (process.env.SHELF_SCREENSHOTS) await page.screenshot({ path: process.env.SHELF_SCREENSHOTS + '/search-' + theme + '-' + width + '.png' })
			await button('清空搜索').click()
			assert.ok(await focused())
			assert.equal(await search.inputValue(), '')
			await search.fill('无匹配')
			await page.getByText('未找到匹配的文档').waitFor()
			await search.press('Escape')
			assert.equal(await search.inputValue(), '')
			assert.ok(await focused())
			const horizontal = await button('继续阅读 ' + original).evaluate(
				item => item.querySelector('strong').getBoundingClientRect().left > item.querySelector('svg').getBoundingClientRect().right
			)
			assert.equal(horizontal, width <= 640)
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width))
		}
	}
	await search.fill('大文件')
	await button('管理 ' + original).click()
	await page.getByRole('menuitem', { name: '从书架移除' }).click()
	await search.waitFor({ state: 'detached' })
	await open('新笔记.md')
	assert.equal(await search.inputValue(), '')
	await button('继续阅读 新笔记.md').waitFor()
	await search.fill('新笔记')
	await open('另一篇.md')
	assert.equal(await search.inputValue(), '')
	await button('继续阅读 另一篇.md').waitFor()
	assert.deepEqual(errors, [])
	console.log('Passed toolbar focus, sizing, filtering and reset across 8 widths and 4 themes')
} finally {
	await browser.close()
}
