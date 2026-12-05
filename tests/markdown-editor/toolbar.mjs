import { readFileSync } from 'node:fs'

export async function chooseMarkdownAction(page, name, menu = '更多操作') {
	await page.getByRole('button', { name: menu, exact: true }).click()
	await page.getByRole('menuitem', { name, exact: true }).click()
}

export async function selectMarkdownFile(page, name, content) {
	await page.getByLabel('选择文件', { exact: true }).setInputFiles({ name, mimeType: 'text/markdown', buffer: Buffer.from(content) })
}

export async function downloadMarkdown(page) {
	const [file] = await Promise.all([page.waitForEvent('download'), chooseMarkdownAction(page, '下载')])
	return readFileSync(await file.path(), 'utf8')
}
