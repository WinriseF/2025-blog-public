// Real structured-cloned handles, using OPFS fixtures instead of automating OS pickers.
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const tmp = mkdtempSync(join(tmpdir(), 'toolbox-local-files-'))
const dbFile = join(tmp, 'fixture.sqlite')
assert.equal(spawnSync('python3', ['tests/database/make-fixture.py', '--output', dbFile]).status, 0)
const log = readFileSync('tests/codex-session/fixtures/basic-rollout.jsonl', 'utf8')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
await context.addInitScript(() => {
	window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(location.pathname.split('/').at(-1))
	window.showOpenFilePicker = async options => {
		window.pickerOptions = options
		return [await (await navigator.storage.getDirectory()).getFileHandle(location.pathname.endsWith('/database') ? (window.fixtureName || 'fixture.sqlite') : 'temporary.md')]
	}
	const original = Worker.prototype.postMessage
	window.batches = []
	Worker.prototype.postMessage = function (message, ...args) {
		if (message.type === 'parse-batch') window.batches.push(message.sources.map(item => item.relativePath))
		return original.call(this, message, ...args)
	}
	if (sessionStorage.getItem('test-permission') === 'prompt') {
		const request = FileSystemHandle.prototype.requestPermission
		FileSystemHandle.prototype.queryPermission = async () => 'prompt'
		FileSystemHandle.prototype.requestPermission = async function (options) {
			sessionStorage.setItem('test-permission', 'granted')
			return request.call(this, options)
		}
	}
})
const page = await context.newPage()
const errors = []
page.on('pageerror', error => errors.push(error.message))
const go = async (tool, label = '选择目录') => {
	await page.goto(baseUrl + '/toolbox/' + tool)
	await page.getByRole('button', { name: label, exact: true }).waitFor()
	await page.waitForFunction(label => Array.from(document.querySelectorAll('button')).some(button => button.textContent.trim() === label && !button.disabled), label)
}
const pickFolder = () => page.getByRole('button', { name: '选择目录', exact: true }).click()
const saved = tool =>
	page.evaluate(
		tool =>
			new Promise((resolve, reject) => {
				const request = indexedDB.open('toolbox-local-files', 1)
				request.onerror = () => reject(request.error)
				request.onsuccess = () => {
					const db = request.result
					const read = db.transaction('sources').objectStore('sources').get(tool)
					read.onsuccess = () => {
						const row = read.result
						resolve(row ? { id: row.id, name: row.handle.name, path: row.path } : null)
						db.close()
					}
				}
			}),
		tool
	)
const refresh = () => page.getByRole('button', { name: '刷新', exact: true }).click()
async function write(path, content) {
	await page.evaluate(
		async ([path, content]) => {
			const names = path.split('/')
			let folder = await navigator.storage.getDirectory()
			for (const name of names.slice(0, -1)) folder = await folder.getDirectoryHandle(name, { create: true })
			const file = await folder.getFileHandle(names.at(-1), { create: true })
			const writable = await file.createWritable()
			await writable.write(typeof content === 'string' ? content : new Uint8Array(content))
			await writable.close()
		},
		[path, content]
	)
}
try {
	await go('markdown')
	await write('markdown/docs/first.md', '\uFEFF# First\r\n')
	await write('markdown/docs/second.md', '# Second\n')
	await write('temporary.md', '# Temporary\n')
	await pickFolder()
	await page.getByRole('dialog').getByRole('button', { name: 'docs', exact: true }).click()
	await page.getByRole('dialog').getByRole('button', { name: 'first.md', exact: true }).click()
	await page.waitForFunction(() => document.querySelector('textarea')?.value === '# First\n')
	const markdownSource = await saved('markdown')
	assert.equal(markdownSource.path, 'docs/first.md')
	await page.reload()
	await page.waitForFunction(() => document.querySelector('textarea')?.value === '# First\n')
	await page.locator('textarea').fill('# Saved\n')
	await page.getByRole('button', { name: '保存原文件' }).click()
	await page.getByText('已保存到原文件', { exact: true }).waitFor()
	const raw = await page.evaluate(async () => {
		const root = await navigator.storage.getDirectory()
		const file = await (await (await root.getDirectoryHandle('markdown')).getDirectoryHandle('docs')).getFileHandle('first.md')
		return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await (await file.getFile()).arrayBuffer())
	})
	assert.equal(raw, '\uFEFF# Saved\r\n')
	await page.locator('textarea').fill('# Unsaved')
	page.once('dialog', dialog => dialog.dismiss())
	await page.getByRole('button', { name: '选择文件', exact: true }).click()
	await page.waitForFunction(() => !Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === '选择文件')?.disabled)
	assert.equal(await page.locator('textarea').inputValue(), '# Unsaved')
	assert.equal((await saved('markdown')).id, markdownSource.id)
	page.once('dialog', dialog => dialog.accept())
	await refresh()
	await page.waitForFunction(() => document.querySelector('textarea')?.value === '# Saved\n')
	await page.evaluate(() => sessionStorage.setItem('test-permission', 'prompt'))
	await page.reload()
	await page.getByRole('button', { name: '打开已记住的位置' }).waitFor()
	assert.notEqual(await page.locator('textarea').inputValue(), '# Saved\n')
	await page.getByRole('button', { name: '打开已记住的位置' }).click()
	await page.waitForFunction(() => document.querySelector('textarea')?.value === '# Saved\n')
	await page.getByRole('button', { name: '解绑', exact: true }).click()
	await page.waitForFunction(() => !document.body.textContent.includes('已记住：markdown'))
	assert.equal(await saved('markdown'), null)
	assert.equal(await page.locator('textarea').inputValue(), '# Saved\n')
	console.log('Markdown: saved handle, last path, restore permission, BOM/CRLF save, draft guard, forget')

	await go('codex-session')
	await write('codex-session/2026/a.jsonl', log)
	await write('codex-session/2026/b.jsonl', log)
	await write('codex-session/2026/ignored.txt', 'ignored')
	await pickFolder()
	await page.getByRole('heading', { name: '多 Session 时间线' }).waitFor()
	assert.deepEqual((await page.evaluate(() => window.batches)).flat().sort(), ['2026/a.jsonl', '2026/b.jsonl'])
	await page.reload()
	await page.getByRole('heading', { name: '多 Session 时间线' }).waitFor()
	assert.deepEqual(await page.evaluate(() => window.batches), [])
	await write('codex-session/2026/a.jsonl', log + '\n')
	await page.evaluate(async () =>
		(await (await (await navigator.storage.getDirectory()).getDirectoryHandle('codex-session')).getDirectoryHandle('2026')).removeEntry('b.jsonl')
	)
	await write('codex-session/2026/c.jsonl', log)
	await refresh()
	await page.waitForFunction(() => window.batches.length > 0)
	await page.getByRole('heading', { name: '多 Session 时间线' }).waitFor()
	assert.deepEqual((await page.evaluate(() => window.batches)).flat().sort(), ['2026/a.jsonl', '2026/c.jsonl'])
	await page.getByTitle('2026/c.jsonl', { exact: true }).click()
	await page.getByRole('button', { name: '返回时间线' }).waitFor()
	console.log('Codex: recursive handles, cached restore, changed/new/deleted files, detail down drill')

	await go('version-control')
	await write('version-control/nested/a.txt', 'local repository')
	await pickFolder()
	await page.getByTitle('nested', { exact: true }).click()
	await page.getByTitle('nested/a.txt', { exact: true }).click()
	await page.getByText('local repository', { exact: true }).waitFor()
	const vcSource = await saved('version-control')
	await page.locator('summary', { hasText: '本地文件' }).click()
	await page.getByRole('button', { name: '选择文件', exact: true }).click()
	await page.getByRole('button', { name: /^temporary[.]md/ }).waitFor()
	assert.equal((await saved('version-control')).id, vcSource.id)
	await page.reload()
	await page.getByTitle('nested', { exact: true }).waitFor()
	console.log('Version control: lazy tree, temporary file preserves bound folder, reload')

	await go('database', '选择 SQLite 文件')
	await write('fixture.sqlite', Array.from(readFileSync(dbFile)))
	await write('database/fixture.sqlite', Array.from(readFileSync(dbFile)))
	await write('second.sqlite', Array.from(readFileSync(dbFile)))
	await write('invalid.sqlite', 'invalid database')
	const seedDatabaseBinding = kind => page.evaluate(async kind => {
		const root = await navigator.storage.getDirectory()
		const handle = kind === 'file' ? await root.getFileHandle('fixture.sqlite') : await root.getDirectoryHandle('database')
		const request = indexedDB.open('toolbox-local-files', 1)
		const db = await new Promise((resolve, reject) => {
			request.onsuccess = () => resolve(request.result)
			request.onerror = () => reject(request.error)
		})
		const tx = db.transaction('sources', 'readwrite')
		tx.objectStore('sources').put({ id: 'previous-binding', handle }, 'database')
		await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error) })
		db.close()
	}, kind)
	await seedDatabaseBinding('directory')
	await go('database', '选择 SQLite 文件')
	assert.equal(await page.getByRole('button', { name: '选择目录', exact: true }).count(), 0)
	assert.equal(await page.locator('input[webkitdirectory], input[type=file][multiple]').count(), 0)
	assert.equal(await page.getByText('已记住：database', { exact: true }).count(), 0, 'old directory binding is not restored')
	await page.evaluate(async () => {
		const handle = await (await navigator.storage.getDirectory()).getDirectoryHandle('database')
		const transfer = new DataTransfer()
		transfer.items.add(new File([], handle.name))
		Object.defineProperty(transfer, 'items', { value: [{ kind: 'file', getAsFileSystemHandle: async () => handle, getAsFile: () => null }] })
		document.querySelector('[aria-label="数据库工作台"]').dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }))
	})
	await page.getByRole('alert').filter({ hasText: '不支持目录' }).waitFor()
	await page.getByRole('button', { name: '选择 SQLite 文件', exact: true }).click()
	assert.equal(await page.evaluate(() => window.pickerOptions.multiple), false)
	await page.getByRole('button', { name: '打开表 records', exact: true }).click()
	await page.getByRole('gridcell', { name: '记录 1', exact: true }).waitFor()
	const databaseMenu = page.locator('summary', { hasText: '本地文件' })
	await databaseMenu.click()
	await page.getByRole('button', { name: 'fixture.sqlite', exact: true }).waitFor()
	await page.waitForFunction(() => !!sessionStorage.getItem('toolbox-open:database'))
	await page.reload()
	await page.getByRole('button', { name: '打开表 records', exact: true }).click()
	await page.getByRole('gridcell', { name: '记录 1', exact: true }).waitFor()
	await page.getByRole('button', { name: '关闭数据库', exact: true }).click()
	await page.evaluate(async () => {
		const file = await (await (await navigator.storage.getDirectory()).getFileHandle('fixture.sqlite')).getFile()
		const transfer = new DataTransfer()
		transfer.items.add(file)
		transfer.items.add(new File([file], 'second.sqlite'))
		document.querySelector('[aria-label="数据库工作台"]').dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }))
	})
	await page.getByRole('alert').filter({ hasText: '不支持目录' }).waitFor()
	await page.evaluate(async () => {
		const file = await (await (await navigator.storage.getDirectory()).getFileHandle('fixture.sqlite')).getFile()
		const transfer = new DataTransfer()
		transfer.items.add(file)
		document.querySelector('[aria-label="数据库工作台"]').dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }))
	})
	await page.getByRole('button', { name: '打开表 records', exact: true }).click()
	await page.getByRole('gridcell', { name: '记录 1', exact: true }).waitFor()
	await page.getByRole('button', { name: '关闭数据库', exact: true }).click()
	await page.getByLabel('选择 SQLite 文件', { exact: true }).setInputFiles(dbFile)
	await page.getByRole('button', { name: '打开表 records', exact: true }).click()
	await page.getByRole('gridcell', { name: '记录 1', exact: true }).waitFor()
	const closeDb = () => page.getByRole('button', { name: '关闭数据库', exact: true }).click()
	const recent = page.getByRole('region', { name: '最近打开' })
	const names = () => recent.locator('li button[title]:first-child').allTextContents()
	const chooseDatabase = async name => {
		await page.evaluate(name => { window.fixtureName = name }, name)
		await page.getByRole('button', { name: '选择 SQLite 文件', exact: true }).click()
	}
	await closeDb()
	await seedDatabaseBinding('file')
	await page.reload()
	await recent.getByRole('button', { name: 'fixture.sqlite', exact: true }).waitFor()
	await chooseDatabase('second.sqlite')
	await databaseMenu.click()
	await recent.getByRole('button', { name: 'second.sqlite', exact: true }).waitFor()
	assert.deepEqual(await names(), ['second.sqlite', 'fixture.sqlite'])
	await recent.getByRole('button', { name: 'fixture.sqlite', exact: true }).click()
	await page.waitForFunction(() => document.querySelector('[aria-label="最近打开"] li button')?.textContent === 'fixture.sqlite')
	await closeDb()
	assert.deepEqual(await names(), ['fixture.sqlite', 'second.sqlite'])
	await chooseDatabase('fixture.sqlite')
	await databaseMenu.click()
	await chooseDatabase('invalid.sqlite')
	await page.getByRole('alert').filter({ hasText: 'SQLite' }).first().waitFor()
	await page.waitForFunction(() => !document.querySelector('button[title="从最近打开中移除"]')?.disabled)
	if (!await recent.isVisible()) await databaseMenu.click()
	assert.deepEqual(await names(), ['fixture.sqlite', 'second.sqlite'])
	await page.getByRole('button', { name: '打开表 records', exact: true }).waitFor()
	await recent.getByRole('button', { name: '从最近打开中移除 fixture.sqlite' }).click()
	await recent.getByRole('button', { name: 'fixture.sqlite', exact: true }).waitFor({ state: 'detached' })
	await page.getByRole('button', { name: '打开表 records', exact: true }).waitFor()
	await page.reload()
	await recent.getByRole('button', { name: 'second.sqlite', exact: true }).waitFor()
	assert.deepEqual(await names(), ['second.sqlite'])
	await page.evaluate(() => { FileSystemHandle.prototype.requestPermission = async () => 'denied' })
	await recent.getByRole('button', { name: 'second.sqlite', exact: true }).click()
	await page.getByRole('alert').filter({ hasText: '未获得读取权限' }).waitFor()
	assert.deepEqual(await names(), ['second.sqlite'])
	console.log('Database: recent order, deduplication, legacy migration, failed opens, individual removal and denied permission')
	console.log('Database: single-file picker/drop, rejected directories/multiple files, saved handle reload, input fallback')

	// Actual directory input fallback, including more than 100 files.
	const fallback = join(tmp, 'large-folder')
	mkdirSync(fallback)
	for (let i = 0; i < 2048; i++) writeFileSync(join(fallback, `file-${i}.md`), '# Fallback')
	await go('markdown')
	await page.getByLabel('选择目录', { exact: true }).setInputFiles(fallback)
	await page.getByRole('dialog').getByText('1 / 22 · 2048 项', { exact: true }).waitFor()
	await page.getByRole('dialog').getByRole('button', { name: '下一页', exact: true }).click()
	await page.getByRole('dialog').getByText('2 / 22 · 2048 项', { exact: true }).waitFor()
	await page.getByRole('dialog').getByLabel('搜索当前目录').fill('file-2047.md')
	await page.getByRole('dialog').getByRole('button', { name: 'file-2047.md', exact: true }).click()
	await page.waitForFunction(() => document.querySelector('textarea')?.value === '# Fallback')
	assert.equal(await saved('markdown'), null)
	console.log('Fallback: 2048 files, paginated browsing, no fake persistent handle')
	await page.evaluate(() => {
		const transfer = new DataTransfer()
		transfer.items.add(new File(['# Dropped'], 'dragged.md', { type: 'text/markdown' }))
		document.querySelector('textarea').dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }))
	})
	await page.waitForFunction(() => document.querySelector('textarea')?.value === '# Dropped')
	await page.getByRole('button', { name: '选择文件', exact: true }).click()
	await page.waitForFunction(() => document.querySelector('textarea')?.value === '# Temporary\n')
	assert.equal((await saved('markdown')).name, 'temporary.md')
	await page.reload()
	await page.waitForFunction(() => document.querySelector('textarea')?.value === '# Temporary\n')
	console.log('File drops and direct single-file handle persistence')
	assert.deepEqual(errors, [])
} catch (error) {
	console.error('Page:', page.url(), (await page.locator('body').innerText()).slice(0, 1600), errors)
	throw error
} finally {
	await browser.close()
	rmSync(tmp, { recursive: true, force: true })
}
