import { readFileSync } from 'node:fs'

export async function chooseMarkdownAction(page, name) {
	await page.getByRole('button', { name: '更多操作', exact: true }).click()
	await page.getByRole('menuitem', { name, exact: true }).click()
}

export async function selectMarkdownFile(page, name, content) {
	if (await page.getByRole('button', { name: '返回书架' }).count()) {
		await dropMarkdown(page, { name, content })
	} else {
		await page.getByLabel('选择文件', { exact: true }).setInputFiles({ name, mimeType: 'text/markdown', buffer: Buffer.from(content) })
	}
}

// Exercise in-reader replacement through the same drop handler as a user dragging a file or folder.
export async function dropMarkdown(page, { name, content, directory }) {
	await page.locator('.cm-content').evaluate(
		async (editor, { name, content, directory }) => {
			const transfer = new DataTransfer()
			transfer.items.add(new File([content ?? ''], name ?? directory, { type: 'text/markdown' }))
			if (directory) {
				const handle = await (await navigator.storage.getDirectory()).getDirectoryHandle(directory)
				// Chromium returns a fresh DataTransferItem wrapper on each indexed read.
				Object.defineProperty(transfer, 'items', {
					value: [
						{
							kind: 'file',
							getAsFileSystemHandle: async () => handle,
							getAsFile: () => null
						}
					]
				})
			}
			editor.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }))
		},
		{ name, content, directory }
	)
}

export async function openFromShelf(page, label = '打开文件') {
	await page.getByRole('button', { name: '返回书架', exact: true }).click()
	await page.getByRole('button', { name: label, exact: true }).click()
}

export async function downloadMarkdown(page) {
	const [file] = await Promise.all([page.waitForEvent('download'), chooseMarkdownAction(page, '下载')])
	return readFileSync(await file.path(), 'utf8')
}
