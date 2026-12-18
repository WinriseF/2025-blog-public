// Retention runs through the editor's real open, edit, and close paths.
import { readDrafts, waitForDraft, failDraftWrites } from './draft-helpers.mjs'
import { selectMarkdownFile } from './toolbar.mjs'
import assert from 'node:assert/strict'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
	const context = await browser.newContext()
	const open = async () => {
		const page = await context.newPage()
		page.on('dialog', d => d.accept())
		await page.goto(baseUrl + '/toolbox/markdown')
		await page.getByRole('button', { name: '打开文件', exact: true }).waitFor()
		await page.waitForFunction(() => navigator.locks.query().then(({ held }) => held.some(l => l.name.startsWith('markdown-slot:'))))
		return page
	}
	const write = async (page, name) => {
		await selectMarkdownFile(page, name, name)
		await page.locator('.cm-content').getByText(name, { exact: true }).click()
		await page.keyboard.press('End')
		await page.keyboard.type(' changed')
		await waitForDraft(page, row => row.name === name)
	}
	const names = async page => (await readDrafts(page)).map(row => row.name).sort()
	const active = await open()
	await write(active, 'active.md')
	// Seed draft rows to exercise expiration separately from size and count.
	const seed = (names, bytes, time) => active.evaluate(([names, bytes, time]) => new Promise((resolve, reject) => {
		const req = indexedDB.open('markdown-recovery')
		req.onerror = () => reject(req.error)
		req.onsuccess = () => {
			const db = req.result, tx = db.transaction(['drafts', 'summaries'], 'readwrite')
			const original = new Blob([new Uint8Array(bytes)])
			names.forEach((name, i) => {
				const info = { id: name, name, time: time + i }
				tx.objectStore('drafts').put({ ...info, original, content: new Blob(['text']) })
				tx.objectStore('summaries').put({ ...info, size: 4, bytes: bytes + 4 })
			})
			tx.oncomplete = () => { db.close(); resolve() }
			tx.onabort = () => { db.close(); reject(tx.error) }
		}
	}), [names, bytes, time])
	await seed(['expired.md'], 0, 1)
	await seed(['recent.md'], 0, Date.now())
	const viewer = await open()
	await viewer.getByRole('button', { name: '继续编辑 recent.md' }).waitFor()
	assert.deepEqual(await names(viewer), ['active.md', 'recent.md'])
	await viewer.close()
	for (let i = 1; i <= 12; i++) {
		const page = await open()
		await write(page, i + '.md')
		assert.equal((await names(page)).length, Math.min(10, i + 2))
		await page.close()
	}
	assert.deepEqual(await names(active), ['active.md', ...Array.from({ length: 9 }, (_, i) => (i + 4) + '.md')].sort())

	await seed(['old-large.md', 'new-large.md'], 33 * 1024 * 1024, Date.now())
	const page = await open()
	const offers = page.getByRole('button', { name: /^继续编辑 / })
	await offers.filter({ hasText: 'new-large.md' }).waitFor()
	assert.equal(await offers.count(), 1, 'The active editor must not be offered for recovery')
	assert.deepEqual(await names(page), ['active.md', 'new-large.md'])
	const discard = async () => {
		await page.getByRole('button', {name:'管理 new-large.md'}).click()
		await page.getByRole('menuitem',{name:'丢弃草稿'}).click()
	}
	page.removeAllListeners('dialog')
	page.once('dialog', dialog => dialog.dismiss())
	await discard()
	assert.deepEqual(await names(page), ['active.md', 'new-large.md'])
	page.once('dialog', dialog => dialog.accept())
	await discard()
	await offers.waitFor({ state: 'detached' })
	await page.reload()
	await page.getByRole('button', { name: '打开文件', exact: true }).waitFor()
	assert.deepEqual(await names(page), ['active.md'])
	await page.close()
	await active.close()

	// Persistent IDB failure must not grow a new localStorage key per closed tab.
	await context.addInitScript(failDraftWrites)
	for (let i = 0; i < 12; i++) {
		const tab = await open()
		await tab.getByRole('button', {name: '新建文档'}).click()
		await tab.locator('.cm-content').click()
		await tab.keyboard.type(' recovered ' + i)
		await tab.evaluate(() => window.dispatchEvent(new Event('pagehide')))
		const count = await tab.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('markdown-exit:')).length)
		assert.equal(count, Math.min(i + 1, 10))
		await tab.close()
	}
	console.log('13 editing sessions stayed at 10 drafts; automatic size/age cleanup preserved the active tab')
} finally {
	await browser.close()
}
