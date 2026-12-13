// Browser fallback without persistent file handles, including relinking and independent drafts.
import assert from 'node:assert/strict'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
	const page = await browser.newPage({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true })
	page.setDefaultTimeout(9000)
	page.on('dialog', dialog => dialog.accept())
	const errors = []
	page.on('pageerror', e => errors.push(e.message))
	await page.addInitScript(() => {
		window.showOpenFilePicker = undefined
		window.showDirectoryPicker = undefined
	})
	await page.goto(baseUrl + '/toolbox/markdown')
	const button = name => page.getByRole('button', { name, exact: true })
	const choose = async (trigger, name, text) => {
		const [picker] = await Promise.all([page.waitForEvent('filechooser'), trigger.click()])
		await picker.setFiles({ name, mimeType: 'text/markdown', buffer: Buffer.from(text) })
	}
	const menu = async label => {
		await button('管理 note.md').click()
		return page.getByRole('menuitem', { name: label, exact: true })
	}
	const editor = page.locator('.cm-content')
	const read = button('继续阅读 note.md')
	await choose(button('打开文件'), 'note.md', '旧文档')
	await editor.getByText('旧文档').waitFor()
	await button('返回书架').click()
	await read.waitFor()
	await page.reload()
	await choose(read, 'note.md', '原文件已更新')
	await editor.getByText('原文件已更新').click()
	await page.keyboard.press('End')
	await page.keyboard.insertText('未保存')
	await button('回到书架').click()
	await page.getByText('有草稿', { exact: true }).waitFor()
	assert.equal(await read.count(), 1)
	await (await menu('从书架移除')).click()
	await read.waitFor({ state: 'detached' })
	await button('恢复').click()
	await editor.getByText('原文件已更新未保存').waitFor()
	await button('返回书架').click()
	await button('丢弃').click()
	await page.getByLabel('可恢复草稿').waitFor({ state: 'detached' })
	await page.getByRole('heading', { name: '我的书架' }).waitFor()
	const [batch] = await Promise.all([page.waitForEvent('filechooser'), button('打开文件').click()])
	const names = ['第一篇.md', '第二篇.markdown', '第三篇.mdx', '第四篇.mdown']
	const accept = (await batch.element().getAttribute('accept')).split(',')
	for (const name of names) assert.ok(accept.includes(name.slice(name.lastIndexOf('.'))))
	await batch.setFiles(names.map(name => ({ name, mimeType: 'text/markdown', buffer: Buffer.from('# ' + name) })))
	for (const name of names) await button('继续阅读 ' + name).waitFor()
	await button('继续阅读 第二篇.markdown').click()
	await editor.getByText('第二篇.markdown', { exact: true }).waitFor()
	await button('返回书架').click()
	await button('继续阅读 第一篇.md').waitFor()
	const dropFiles = files =>
		page.evaluate(entries => {
			const dt = new DataTransfer()
			for (const [name, text] of entries) dt.items.add(new File([text], name))
			document.querySelector('h1').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
		}, Object.entries(files))
	await dropFiles({ '拖入甲.md': '甲', '拖入乙.md': '乙', '图片.png': '' })
	await button('继续阅读 拖入甲.md').waitFor()
	await button('继续阅读 拖入乙.md').waitFor()
	assert.equal(await button('继续阅读 图片.png').count(), 0)
	assert.equal(await button('浏览文件').count(), 0)
	assert.equal(await editor.count(), 0)
	await dropFiles({ '拖入.md': '# 拖入文件' })
	await editor.getByText('拖入文件').waitFor()
	await button('拖入.md').tap()
	await page.getByLabel('文件名', { exact: true }).fill('阅读材料')
	await button('修改显示名称，不更改原文件').tap()
	await button('阅读材料.md').waitFor()
	await button('返回书架').click()
	await button('继续阅读 阅读材料.md').waitFor()
	await page.reload()
	await choose(button('继续阅读 阅读材料.md'), '拖入.md', '# 拖入文件')
	await button('阅读材料.md').waitFor()
	assert.deepEqual(errors, [])
	console.log('Passed mobile reselect, draft independence and drop')
} finally {
	await browser.close()
}
