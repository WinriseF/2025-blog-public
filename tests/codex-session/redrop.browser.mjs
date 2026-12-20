// Exercise actual directory drops, without a picker, cloned handles or private logs.
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { baseUrl, chromium } from '../database/browser-helpers.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
const root = mkdtempSync(join(tmpdir(), 'session-redrop-'))
try {
	const folder = join(root, 'sessions')
	const month = join(folder, '2026')
	mkdirSync(month, { recursive: true })
	const log = readFileSync('tests/codex-session/fixtures/basic-rollout.jsonl', 'utf8').replace('gpt-test', 'gpt-6-sol')
	const message = n =>
		JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '测试消息-' + n }] } }) + '\n'
	const active = join(month, 'active.jsonl')
	writeFileSync(active, log)
	writeFileSync(join(month, 'older.jsonl'), log)
	// Cross the decoded preview threshold without writing a large file to disk.
	const messages = Array.from({ length: 24 }, (_, n) => message(n)).join('')
	const padding = (JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', padding: 'x'.repeat(256 * 1024) } }) + '\n').repeat(400)
	writeFileSync(join(month, 'large.jsonl.gz'), gzipSync(log + messages + padding, { level: 1 }))

	const page = await browser.newPage({ reducedMotion: 'reduce' })
	const errors = []
	page.on('pageerror', error => errors.push(error.message))
	await page.addInitScript(() => {
		window.batches = []
		window.previews = []
		window.audits = 0
		window.handleRequests = 0
		DataTransferItem.prototype.getAsFileSystemHandle = async () => {
			window.handleRequests++
			throw new DOMException('Unavailable', 'NotAllowedError')
		}
		window.Worker = class extends Worker {
			constructor(...args) {
				super(...args)
				this.addEventListener('message', ({ data }) => {
					if (data.type === 'batch-preview') {
						const { sessions, view } = data.result
						window.previews.push([sessions.length, view.ordered.length, view.usage.total.steps])
					}
					if (data.type === 'batch-success') {
						const { cache, sessions, view } = data.result
						window.batches.push([cache.hits, cache.memory, cache.parsed, sessions.length, view.metrics.total.total])
					}
				})
			}
			postMessage(message, ...args) {
				if (message.type === 'parse') window.audits++
				return super.postMessage(message, ...args)
			}
		}
	})
	const cdp = await page.context().newCDPSession(page)
	const button = name => page.getByRole('button', { name, exact: true })
	async function drop(directory, expected) {
		await page.goto(baseUrl + '/toolbox/codex-session')
		await page.waitForFunction(() => document.querySelector('input[webkitdirectory]')?.closest('section')?.querySelector('button:enabled'))
		assert.deepEqual(await page.evaluate(() => window.batches), [])
		const box = await page.getByText('将 sessions 文件夹拖到这里').boundingBox()
		for (const type of ['dragEnter', 'dragOver', 'drop']) {
			await cdp.send('Input.dispatchDragEvent', { type, x: box.x + 5, y: box.y + 5, data: { items: [], files: [directory], dragOperationsMask: 1 } })
		}
		await page.waitForFunction(() => window.batches.length === 1)
		assert.equal(await page.evaluate(() => window.handleRequests), 0)
		assert.deepEqual(await page.evaluate(() => window.batches[0]), expected)
	}
	// Slow the first parser load to exercise progressive results even on fast machines.
	await page.route(
		'**/timeline-batch.js',
		async route => {
			await new Promise(resolve => setTimeout(resolve, 250))
			await route.continue()
		},
		{ times: 1 }
	)
	await drop(folder, [0, 0, 3, 3, 450])
	const previews = await page.evaluate(() => window.previews)
	assert.ok(previews.length > 0)
	for (const [cards, ranked, steps] of previews) {
		assert.ok(cards > 0 && cards < 3)
		assert.equal(ranked, cards)
		assert.equal(steps, cards)
	}
	await button('对话速览').click()
	await page.getByText('测试消息-0', { exact: true }).waitFor()
	await button('继续阅读').click()
	await page.getByText('测试消息-15', { exact: true }).waitFor()
	assert.equal(await page.evaluate(() => window.audits), 0)
	await button('返回时间线').click()
	await drop(month, [3, 0, 0, 3, 450])
	appendFileSync(active, message('changed'))
	writeFileSync(join(month, 'new.jsonl'), log)
	await drop(folder, [2, 0, 2, 4, 600])
	await page.locator('summary').filter({ hasText: '模型与每日用量' }).click()
	await button('按日期').click()
	const [download] = await Promise.all([page.waitForEvent('download'), button('导出汇总 JSON').click()])
	const exported = JSON.parse(readFileSync(await download.path(), 'utf8'))
	assert.equal(exported.total.steps, 4)
	assert.equal(exported.models['gpt-6-sol'].tokens, 600)
	assert.equal(exported.total.priced, 4)
	assert.ok(exported.total.cost > 0)
	assert.equal(Object.values(exported.days)[0].tokens, 600)
	for (const n of [1, 2]) {
		appendFileSync(
			active,
			JSON.stringify({
				type: 'token_usage_record',
				payload: { response_id: 'append-' + n, usage: { total_tokens: 50, input_tokens: 50 } }
			}) + '\n'
		)
		await button('刷新').click()
		await page.waitForFunction(n => window.batches.length > n, n)
		assert.deepEqual(await page.evaluate(() => window.batches.at(-1)), [0, 3, 1, 4, 600 + n * 50])
	}
	await drop(folder, [4, 0, 0, 4, 700])
	await page.setViewportSize({ width: 390, height: 844 })
	await page.getByRole('region', { name: '跨会话搜索' }).waitFor()
	await page.locator('summary').filter({ hasText: '模型与每日用量' }).click()
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
	assert.deepEqual(errors, [])
	console.log('Folder drops, changed files, conversation pages, usage export and live refresh passed')
} finally {
	await browser.close()
	rmSync(root, { recursive: true, force: true })
}
