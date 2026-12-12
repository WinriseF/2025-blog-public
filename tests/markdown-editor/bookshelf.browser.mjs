import assert from 'node:assert/strict'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
	for (const width of [1280, 390]) {
		const page = await browser.newPage({ viewport: { width, height: 840 }, hasTouch: width < 640, isMobile: width < 640 })
		page.setDefaultTimeout(8000)
		const errors = []
		page.on('pageerror', e => {
			errors.push(e.message)
			console.log(e.message)
		})
		page.on('console', m => {
			if (m.type() === 'error' && /hydrated|hydration/i.test(m.text())) errors.push(m.text())
		})
		page.on('dialog', d => d.accept())
		await page.addInitScript(() => {
			window.showOpenFilePicker = async () => [await (await navigator.storage.getDirectory()).getFileHandle('阅读示例.md')]
			window.showDirectoryPicker = async () => await navigator.storage.getDirectory()
			const get = FileSystemFileHandle.prototype.getFile
			window.readCount = 0
			FileSystemFileHandle.prototype.getFile = function () {
				window.readCount++
				return get.call(this)
			}
		})
		const button = name => page.getByRole('button', { name, exact: true })
		const editor = page.locator('.cm-content')
		const shelf = page.getByRole('heading', { name: '我的书架' })
		await page.goto(baseUrl + '/toolbox/markdown', { waitUntil: 'domcontentloaded' })
		await button('打开文件').waitFor()
		assert.equal(await editor.count(), 0)
		await page.evaluate(async () => {
			const folder = await navigator.storage.getDirectory()
			for (const name of ['阅读示例.md', '开发笔记.md', 'Markdown 使用指南和非常非常长的文件名称.md', 'README.md']) {
				const handle = await folder.getFileHandle(name, { create: true })
				const writer = await handle.createWritable()
				await writer.write(
					'# ' + name + '\n\n' + Array.from({ length: 3000 }, (_, i) => '段落 ' + i + ' · The quick brown fox jumps over the lazy dog.').join('\n\n')
				)
				await writer.close()
			}
		})
		await page.waitForTimeout(300)
		if (process.env.SHELF_SCREENSHOTS) await page.screenshot({ path: process.env.SHELF_SCREENSHOTS + '/empty' + width + '.png' })
		await button('打开文件').click()
		await editor.waitFor()
		await page.waitForFunction(() => document.documentElement.scrollHeight > 20000)
		await page.waitForTimeout(450)
		await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight * 0.42))
		await page.waitForTimeout(450)
		const line = () =>
			editor.evaluate(el => {
				const view = el.cmTile.root.view
				return view.state.doc.lineAt(view.posAtCoords({ x: el.getBoundingClientRect().left + 2, y: 1 }, false)).number
			})
		const before = await line()
		await button('回到书架').click()
		await shelf.waitFor()
		const read = button('继续阅读 阅读示例.md')
		await read.waitFor()
		assert.ok(before > 2000)
		await page.reload()
		await read.waitFor()
		assert.equal(await page.evaluate(() => window.readCount), 0)
		await read.click()
		await editor.waitFor()
		await page.waitForTimeout(1100)
		console.log(width, 'reading line', before, '→', await line())
		assert.ok(Math.abs((await line()) - before) < 8)
		await button('回到书架').click()
		await read.waitFor()
		await page
			.getByText(/4[0-4]%/)
			.first()
			.waitFor()
		await button('管理 阅读示例.md').click()
		await page.getByRole('menuitem', { name: '置顶', exact: true }).click()
		await page.getByRole('heading', { name: '已置顶' }).waitFor()
		for (const name of ['开发笔记.md', 'Markdown 使用指南和非常非常长的文件名称.md', 'README.md']) {
			await button('打开文件夹').click()
			await page.locator('#shelf-browser').getByText(name, { exact: true }).click()
			await editor.waitFor()
			await button('返回书架').click()
			await read.waitFor()
		}
		await page.getByLabel('搜索文档').fill('开发')
		assert.equal(await read.count(), 0)
		await button('清空搜索').click()
		await read.waitFor()
		await page.reload()
		await read.waitFor()
		const cards = page.getByRole('button', { name: /^继续阅读 / })
		const positions = await cards.evaluateAll(items => items.slice(1).map(item => item.getBoundingClientRect().left))
		assert.equal(new Set(positions).size, width <= 640 ? 1 : 3)
		await page.waitForTimeout(300)
		if (process.env.SHELF_SCREENSHOTS) await page.screenshot({ path: process.env.SHELF_SCREENSHOTS + '/shelf' + width + '.png' })
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
		await button('管理 阅读示例.md').click()
		await page.getByRole('menuitem', { name: '从头阅读', exact: true }).click()
		await editor.waitFor()
		await button('回到书架').waitFor()
		assert.equal(await page.evaluate(() => window.scrollY), 0)
		await button('回到书架').click()
		await read.waitFor()
		await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('阅读示例.md'))
		await read.click()
		await button('重新关联文件').waitFor()
		await page.evaluate(async () => {
			const handle = await (await navigator.storage.getDirectory()).getFileHandle('阅读示例.md', { create: true })
			const writer = await handle.createWritable()
			await writer.write('重新关联成功')
			await writer.close()
		})
		await button('重新关联文件').click()
		await editor.getByText('重新关联成功').waitFor()
		await button('返回书架').click()
		await read.waitFor()
		assert.equal(await read.count(), 1)
		if (width === 390) {
			await page.setViewportSize({ width: 320, height: 680 })
			for (const theme of ['dawn', 'noon', 'sunset', 'night']) {
				await page.evaluate(value => localStorage.setItem('blog-pinned-theme', value), theme)
				await page.reload()
				await read.waitFor()
				assert.equal(await page.evaluate(() => document.documentElement.dataset.timeTheme), theme)
				assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), theme)
			}
			await page.setViewportSize({ width, height: 840 })
			await page.waitForTimeout(400)
			if (process.env.SHELF_SCREENSHOTS) await page.screenshot({ path: process.env.SHELF_SCREENSHOTS + '/night390.png' })
		}
		await button('新建文档').click()
		await button('未命名.md').click()
		const filename = page.getByRole('textbox', { name: '文件名', exact: true })
		await filename.fill('阅读笔记')
		await filename.press('Enter')
		await button('阅读笔记.md').click()
		await filename.fill('取消命名')
		await filename.press('Escape')
		await button('阅读笔记.md').waitFor()
		await editor.click()
		await page.keyboard.insertText('需要保留的临时草稿')
		await button('返回书架').click()
		await page.getByText('阅读笔记.md', { exact: true }).waitFor()
		await button('恢复').click()
		await button('阅读笔记.md').click()
		await filename.fill('新笔记.md')
		await filename.blur()
		await button('新笔记.md').waitFor()
		await page.getByLabel('更多操作', { exact: true }).click()
		const downloading = page.waitForEvent('download')
		await page.getByText('下载', { exact: true }).click()
		assert.equal((await downloading).suggestedFilename(), '新笔记.md')
		await editor.getByText('需要保留的临时草稿').waitFor()
		assert.deepEqual(errors, [])
		await page.close()
	}
} finally {
	await browser.close()
}
