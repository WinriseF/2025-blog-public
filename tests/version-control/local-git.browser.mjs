// Real directory handles, packed objects and a browser-owned export sink.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const root = mkdtempSync(join(tmpdir(), 'version-control-browser-'))
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const write = value => writeFileSync(join(root, 'notes.txt'), value)
const browser = await chromium.launch({ channel: 'chrome' })
const bare = mkdtempSync(join(tmpdir(), 'browser-bare-'))
let page
async function openFolder(folder) {
	const page = await browser.newPage()
	page.setDefaultTimeout(12000)
	page.on('pageerror', error => console.error(error.message))
	await page.goto(baseUrl + '/toolbox/version-control', { waitUntil: 'domcontentloaded' })
	await page.getByRole('button', { name: '本机', exact: true }).click()
	const session = await page.context().newCDPSession(page)
	for (const type of ['dragEnter', 'dragOver', 'drop']) {
		await session.send('Input.dispatchDragEvent', { type, x: 600, y: 350, data: { items: [], files: [folder], dragOperationsMask: 1 } })
	}
	return page
}

try {
	git('init', '-q', '-b', 'main')
	git('config', 'user.email', 'fixture@example.invalid')
	git('config', 'user.name', 'fixture')
	write('initial\n')
	git('add', '.')
	git('commit', '-qm', 'initial history')
	git('tag', '-a', 'v0.1.1', '-m', 'fixture tag')
	git('tag', '-a', 'nested-release', 'v0.1.1', '-m', 'nested tag')
	git('tag', 'blob-tag', 'HEAD:notes.txt')
	git('branch', 'feature')
	write('committed\n')
	git('commit', '-qam', 'second history')
	git('mv', 'notes.txt', 'renamed.txt')
	git('commit', '-qm', 'renamed file')
	git('branch', 'rename-example')
	git('branch', '-f', 'main-before-rename', 'HEAD~1')
	git('checkout', '-q', 'main-before-rename')
	git('clone', '--bare', '.', bare)
	writeFileSync(join(root, 'untracked-stash.txt'), 'stash content\n')
	git('stash', 'push', '-u', '-m', 'stashed example')
	git('gc', '--quiet')
	write('staged\n')
	git('add', 'notes.txt')
	write('working\n')
	page = await openFolder(root)
	await page.evaluate(() => {
		// Exercise the download fallback with a real browser download.
		Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true })
	})

	await page.locator('span[title="v0.1.1"]').waitFor()
	await page.locator('span[title="nested-release"]').waitFor()
	const filter = page.locator('summary[aria-label="筛选提交分支"]')
	const branch = page.locator('details label[title="main"] input')
	await filter.click()
	await branch.check()
	await filter.click()
	await branch.waitFor({ state: 'detached' })
	await filter.click()
	assert.equal(await branch.isChecked(), true)
	await page.getByRole('checkbox', { name: '全部分支' }).check()
	await filter.click()
	await page.getByTitle('second history', { exact: true }).click()
	await page.getByRole('button', { name: '导出 1', exact: true }).click()
	await page.getByRole('button', { name: 'JSON', exact: true }).click()
	await page.getByRole('button', { name: /^Split/ }).click()
	const download = page.waitForEvent('download')
	await page.getByRole('button', { name: '保存文件', exact: true }).click()
	const data = JSON.parse(readFileSync(await (await download).path(), 'utf8'))
	assert.deepEqual(data.files[0].content, { original: 'initial\n', modified: 'committed\n' })
	await page.getByText('工作区', { exact: true }).first().click()
	for (const [group, old, value] of [
		['暂存', 'committed', 'staged'],
		['未暂存', 'staged', 'working']
	]) {
		await page.getByRole('button', { name: group, exact: true }).click()
		await page.locator('section [title="notes.txt"]').last().click()
		const modal = page.getByRole('dialog', { name: '文件差异' })
		await modal.locator('diffs-container [data-line-type="change-addition"]').filter({ hasText: value }).first().waitFor()
		await modal.locator('diffs-container [data-line-type="change-deletion"]').filter({ hasText: old }).first().waitFor()
		await page.getByRole('button', { name: '关闭', exact: true }).click()
	}
	await page.locator('[title="stash@{0}"]').first().click()
	await page.getByText('untracked-stash.txt', { exact: true }).first().waitFor()
	await page.getByTitle('renamed file', { exact: true }).click()
	const openExport = async () => {
		await page.getByRole('button', { name: '导出 1', exact: true }).click()
		await page.getByRole('button', { name: 'JSON', exact: true }).click()
		await page.getByRole('button', { name: /^GitPatch/ }).click()
	}
	await openExport()
	const patchDownload = page.waitForEvent('download')
	await page.getByRole('button', { name: '保存文件', exact: true }).click()
	const report = JSON.parse(readFileSync(await (await patchDownload).path(), 'utf8'))
	assert.equal(report.files[0].status, 'Renamed')
	const env = { ...process.env, GIT_INDEX_FILE: join(bare, 'test-index') }
	execFileSync('git', ['read-tree', 'rename-example'], { cwd: bare, env })
	execFileSync('git', ['apply', '--check', '--cached', '--reverse', '-'], { cwd: bare, input: report.files[0].content.diff, stdio: 'pipe', env })
	await page.evaluate(() => {
		window.savedEvents = []
		Object.defineProperty(window, 'showSaveFilePicker', {
			value: async () => ({
				createWritable: async () => ({
					write: () => new Promise(resolve => setTimeout(resolve, 200)),
					abort: async () => window.savedEvents.push('abort'),
					close: async () => window.savedEvents.push('close')
				})
			})
		})
	})
	await openExport()
	await page.getByRole('button', { name: '保存文件', exact: true }).click()
	await page.getByRole('button', { name: '取消导出', exact: true }).click()
	await page.waitForFunction(() => window.savedEvents.includes('abort'))
	assert.deepEqual(await page.evaluate(() => window.savedEvents), ['abort'])
	git('stash', 'push', '-m', 'save staged fixture')
	git('switch', '-qc', 'alternative')
	write('theirs\n')
	git('commit', '-qam', 'incoming change')
	git('switch', '-q', 'main-before-rename')
	write('ours\n')
	git('commit', '-qam', 'local change')
	assert.throws(() => git('merge', 'alternative'))
	await page.getByTitle('刷新仓库').click()
	await page.getByTitle('local change', { exact: true }).waitFor()
	await page.getByText('工作区', { exact: true }).first().click()
	await page.getByRole('button', { name: '冲突', exact: true }).click()
	await page.locator('section [title="notes.txt"]').last().click()
	const conflictDialog = page.getByRole('dialog', { name: '文件差异' })
	await conflictDialog.getByLabel('冲突比较视角').selectOption('ours-to-theirs')
	await conflictDialog.locator('diffs-container [data-line-type="change-addition"]').filter({ hasText: 'theirs' }).first().waitFor()
	await conflictDialog.locator('diffs-container [data-line-type="change-deletion"]').filter({ hasText: 'ours' }).first().waitFor()
	// A separate browser context keeps automatic folder restoration out of this scenario.
	await page.close()
	page = await openFolder(bare)
	await page.getByText('BARE', { exact: true }).waitFor()
	await page.locator('span[title="v0.1.1"]').waitFor()
	await page.getByRole('button', { name: '导出 1', exact: true }).waitFor()
	await page.getByRole('button', { name: '文件', exact: true }).click()
	await page.getByRole('button', { name: '文件', exact: true, pressed: true }).waitFor()
	await page.getByText('notes.txt', { exact: true }).first().click()
	await page.getByText('committed', { exact: true }).first().waitFor()
	console.log('Browser Git fixture passed: history, tag, stash, staging, conflicts, rename patch, export cancellation and bare HEAD files')
} catch (e) {
	if (page) console.error((await page.locator('body').innerText()).slice(-1400))
	throw e
} finally {
	await browser.close()
	rmSync(root, { force: true, recursive: true })
	rmSync(bare, { force: true, recursive: true })
}
