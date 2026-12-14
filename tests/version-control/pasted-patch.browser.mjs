// Uses the same running site and Playwright installation as tests/local-files/browser.mjs.
import assert from 'node:assert/strict'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const patch = 'diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -2 +2 @@\n-old\n+new\n'
const browser = await chromium.launch({ channel: 'chrome' })
try {
	for (const width of [1440, 320]) {
		const page = await browser.newPage({ viewport: { width, height: 860 } })
		const button = name => page.getByRole('button', { name, exact: true })
		await page.goto(baseUrl + '/toolbox/version-control')
		const navigation = page.locator('#compact-site-navigation')
		await navigation.waitFor({ state: 'attached' })
		await button('本机').click()
		await page.locator('input[webkitdirectory]').evaluate(input => {
			const files = new DataTransfer()
			const file = new File(['context\nnew\n'], 'a.txt')
			Object.defineProperty(file, 'webkitRelativePath', { value: 'demo/a.txt' })
			files.items.add(file)
			input.files = files.files
			input.dispatchEvent(new Event('change', { bubbles: true }))
		})
		await button('粘贴 Diff').waitFor()
		await navigation.waitFor({ state: 'detached' })
		const drop = (target, name, text) => target.drop({ files: { name, mimeType: 'text/plain', buffer: Buffer.from(text) } })
		await drop(page.locator('aside'), 'changes.txt', patch)
		const folderError = page.getByText('请选择或拖入一个文件夹。', { exact: true })
		await page.locator('[data-sonner-toast][data-type="error"]').filter({ has: folderError }).waitFor()
		assert.equal(await folderError.count(), 1)
		assert.equal(await page.getByRole('heading', { name: '粘贴的 Diff' }).count(), 0)
		await drop(button('粘贴 Diff'), 'changes.txt', patch.replaceAll('a.txt', 'first.txt'))
		await page.locator('section [title="first.txt"]').waitFor()
		await drop(button('粘贴 Diff'), 'review.md', '# Review\n\n```diff\n' + patch.replaceAll('a.txt', 'second.txt') + '```\n')
		await page.locator('section [title="second.txt"]').waitFor()
		await page.evaluate(text => {
			const clipboardData = new DataTransfer()
			clipboardData.setData('text/plain', text)
			document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }))
		}, patch)
		await page.getByRole('heading', { name: '粘贴的 Diff' }).waitFor()
		await page.locator('section [title="a.txt"]').last().click()
		const modal = page.getByRole('dialog', { name: '文件差异' })
		await modal.locator('diffs-container [data-line-type="change-addition"]').first().waitFor()
		assert.equal(await modal.getByTitle(width === 1440 ? '左右分栏' : '统一视图').getAttribute('aria-pressed'), 'true')
		await button('完整文件').click()
		await modal.locator('diffs-container [data-line="1"]').filter({ hasText: 'context' }).first().waitFor()
		await button('关闭').click()
		await page.getByTitle('返回仓库选择').click()
		await navigation.waitFor({ state: 'attached' })
		await page.close()
		console.log('Shared diff tree and full-file preview passed at', width)
	}
} finally { await browser.close() }
