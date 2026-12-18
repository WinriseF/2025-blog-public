import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync, zstdCompressSync } from 'node:zlib'
import { join } from 'node:path'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const log = readFileSync('tests/codex-session/fixtures/basic-rollout.jsonl', 'utf8').replace('echo hello', 'git status; git diff')
const zipped = gzipSync(log)
const browser = await chromium.launch({ channel: 'chrome' })
try {
	const page = await browser.newPage({ viewport: { width: 1360, height: 1000 }, reducedMotion: 'reduce' })
	page.setDefaultTimeout(12000)
	const errors = []
	const assets = new Set()
	page.on('response', response => {
		const path = new URL(response.url()).pathname
		if (path.includes('/wasm/codex-session/')) assets.add(path.split('/').pop())
	})
	page.on('pageerror', e => errors.push(e.message))
	await page.addInitScript(() => {
		localStorage.setItem('blog-pinned-theme', 'night')
		window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('sessions')
	})
	await page.goto(baseUrl + '/toolbox/codex-session')
	assert.equal(assets.size, 0)
	const total = await page.evaluate(
		async ({ log, gz }) => {
			const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('sessions', { create: true })
			let sum = 0
			for (let i = 0; i < 12; i++) {
				const name = 'session-' + i + '.jsonl' + (i === 0 ? '.gz' : '')
				const handle = await dir.getFileHandle(name, { create: true })
				const stream = await handle.createWritable()
				const body = log.replaceAll('demo', i % 2 === 0 ? 'alpha' : 'beta').replaceAll('2026-01-02', '2026-01-' + String(i + 1).padStart(2, '0'))
				await stream.write(i === 0 ? new Uint8Array(gz) : body + ' '.repeat(i === 4 ? 1024 ** 2 : i * 8192))
				await stream.close()
				sum += (await handle.getFile()).size
			}
			return sum
		},
		{ log, gz: [...zipped] }
	)
	const button = name => page.getByRole('button', { name, exact: true })
	const menu = name => page.getByRole('combobox', { name, exact: true })
	const choose = async (name, label) => {
		await menu(name).click()
		await page.getByRole('option', { name: label, exact: true }).click()
	}
	await button('选择目录').click()
	const storage = page.getByRole('region', { name: '文件存储' })
	await storage.waitFor()
	assert.ok(assets.has('session.wasm'))
	assert.ok(!assets.has('zstd.wasm') && !assets.has('images.wasm'))
	assert.ok((await storage.innerText()).includes((total / 1024 ** 2).toFixed(1) + ' MiB'))
	await button('展开存储分析').click()
	const values = storage.locator('dd')
	assert.equal(await values.count(), 6)
	const initial = await values.allTextContents()
	for (const value of await values.all()) await value.click()
	assert.deepEqual(await values.allTextContents(), initial)
	assert.ok((await menu('筛选文件大小').innerText()).includes('全部大小'))
	await page.getByText(/^12 个 Session ·/).waitFor()
	await button('查看前 10').click()
	await button('占用空间').click()
	await button('文件大小').click()
	const checkWidth = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
	await checkWidth()
	const shot = async name => {
		if (process.env.TRACE_SHOTS) await page.screenshot({ path: join(process.env.TRACE_SHOTS, 'sessions-desktop-' + name + '.png'), fullPage: true })
	}
	await choose('Session 排序', '文件从大到小')
	await page.locator('[data-index="0"] p[title="session-4.jsonl"]').waitFor()
	assert.equal(await page.locator('[data-index="0"] p[title]').first().getAttribute('title'), 'session-4.jsonl')
	await shot('expanded')
	await choose('筛选文件大小', '≥ 1 MiB')
	await page.getByText('1 个 Session · 1.0 MiB', { exact: true }).waitFor()
	assert.ok((await menu('Session 排序').innerText()).includes('文件从大到小'))
	await storage.getByRole('button', { name: /session-4\.jsonl/ }).click()
	await page.getByRole('button', { name: /^命令\s*2$/ }).click()
	await page.getByPlaceholder('搜索 git、pnpm build、用途、命令或目录').fill('no matches')
	const [download] = await Promise.all([page.waitForEvent('download'), button('导出全部命令').click()])
	assert.equal(readFileSync(await download.path(), 'utf8'), 'git status; git diff')
	await button('返回时间线').click()
	await page.getByText('1 个 Session · 1.0 MiB', { exact: true }).waitFor()
	await choose('筛选文件大小', '≥ 100 MiB')
	await page.getByText('当前筛选范围内没有 Session').waitFor()
	await button('清除筛选').click()
	await choose('Session 排序', '文件从小到大')
	await page.locator('[data-index="0"] p[title="session-0.jsonl.gz"]').waitFor()
	assert.ok(await page.locator('[data-index="0"] span[title*="JSONL.GZ"]').count())
	await button('Session 数').click()
	await page.getByRole('button', { name: 'alpha 5' }).click()
	await page.getByText(/^5 个 Session ·/).waitFor()
	await checkWidth()
	await shot('filtered')
	await button('清除筛选').click()
	await button('拖动左侧把手调整起点').press('ArrowRight')
	await page.getByText(/^10 个 Session ·/).waitFor()
	const right = button('拖动右侧把手调整终点')
	await right.scrollIntoViewIfNeeded()
	const box = await right.boundingBox()
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
	await page.mouse.down()
	await page.mouse.move(box.x - 100, box.y + box.height / 2, { steps: 4 })
	assert.ok(await page.getByText(/^10 个 Session ·/).isVisible())
	await page.mouse.up()
	await page.getByText(/^[1-9] 个 Session ·/).waitFor()
	await choose('筛选文件大小', '≥ 1 MiB')
	await page.getByText('1 个 Session · 1.0 MiB', { exact: true }).waitFor()
	await checkWidth()
	await button('清除筛选').click()
	await page.getByText(/^12 个 Session ·/).waitFor()
	await page.evaluate(
		async bytes => {
			const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('sessions')
			const existing = await dir.getFileHandle('session-4.jsonl')
			const current = await existing.getFile()
			const append = await existing.createWritable({ keepExistingData: true })
			await append.seek(current.size)
			await append.write(' '.repeat(1024 ** 2))
			await append.close()
			const handle = await dir.getFileHandle('new.jsonl.zst', { create: true })
			const stream = await handle.createWritable()
			await stream.write(new Uint8Array(bytes))
			await stream.close()
		},
		[...zstdCompressSync(log)]
	)
	await button('刷新').click()
	await page.getByText(/^13 个 Session ·/).waitFor()
	assert.ok(assets.has('zstd.wasm'))
	assert.ok((await storage.innerText()).includes('2.0 MiB'))
	await page.waitForFunction(async () => {
		const db = await new Promise((resolve, reject) => {
			const request = indexedDB.open('toolbox-local-files')
			request.onsuccess = () => resolve(request.result)
			request.onerror = () => reject(request.error)
		})
		try {
			return await new Promise((resolve, reject) => {
				const request = db.transaction('session-summaries').objectStore('session-summaries').count()
				request.onsuccess = () => resolve(request.result === 13)
				request.onerror = () => reject(request.error)
			})
		} finally {
			db.close()
		}
	})
	assert.deepEqual(errors, [])
	console.log('Session storage OK')
} finally {
	await browser.close()
}
