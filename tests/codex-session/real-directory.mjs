// Opt-in only. Pass a local log directory as argv[2]. Use an isolated profile.
// Never print paths, queries, command contents or application exceptions.
import assert from 'node:assert/strict'
import { readdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const url = new URL(baseUrl)
if (!process.argv[2] || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
	throw new Error('Run against a local server and supply a rollout directory')
const directory = resolve(process.argv[2])
// Use on-disk bytes, before decompression. Never log file names or paths.
const minBytes = 1024 ** 3
function inventory(root) {
	let bytes = 0,
		count = 0,
		eligible = 0,
		largestBytes = 0,
		largestPath
	for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile() || !/\.jsonl(?:\.gz|\.zst)?$/i.test(entry.name)) continue
		const file = resolve(entry.parentPath, entry.name)
		const size = statSync(file).size
		count++
		bytes += size
		if (size >= minBytes) eligible++
		if (size > largestBytes) {
			largestBytes = size
			largestPath = file
		}
	}
	return { bytes, count, eligible, largestBytes, largestPath }
}
const sample = (() => {
	try {
		return inventory(directory)
	} catch {
		throw new Error('Unable to inspect the selected logs')
	}
})()
const cacheOnly = !!process.env.SESSION_CACHE_ONLY
if (sample.bytes < minBytes) throw new Error('Directory performance tests require at least 1 GiB of real logs')
if (!cacheOnly && !sample.eligible) throw new Error('Detail performance tests require an individual log of at least 1 GiB')
console.log('Input', { files: sample.count, bytes: sample.bytes, atLeastGiB: sample.eligible, largest: sample.largestBytes })
const context = await chromium.launchPersistentContext('', { channel: 'chrome', serviceWorkers: 'block', reducedMotion: 'reduce' })
let stage = 'startup'
try {
	await context.route('**/*', route => (new URL(route.request().url()).origin === url.origin ? route.continue() : route.abort()))
	const page = await context.newPage()
	page.setDefaultTimeout(180000)
	const button = name => page.getByRole('button', { name, exact: true })
	await page.addInitScript(() => {
		window.directoryRuns = []
		window.previews = []
		window.pages = []
		window.auditRequests = 0
		new MutationObserver(() => {
			if (!window.startTime) return
			if (!window.auditDomMs && document.querySelector('[aria-label="Session 审计视图"]')) window.auditDomMs = Math.round(performance.now() - window.startTime)
			if (!window.dashboardMs && document.querySelector('[aria-label="文件存储"]')) window.dashboardMs = Math.round(performance.now() - window.startTime)
			if (!window.conversationMs && document.querySelector('[aria-label="对话速览"] article'))
				window.conversationMs = Math.round(performance.now() - window.startTime)
			if (!window.summaryMs && document.querySelector('[aria-label="会话摘要"]')) window.summaryMs = Math.round(performance.now() - window.startTime)
		}).observe(document, { childList: true, subtree: true })
		window.detailRuns = []
		window.Worker = class extends Worker {
			postMessage(message, ...args) {
				if (message.type === 'parse') window.auditRequests++
				return super.postMessage(message, ...args)
			}
			constructor(...args) {
				super(...args)
				this.addEventListener('message', ({ data }) => {
					if (data.type === 'page') window.pages.push({ count: data.page.messages.length, through: data.page.through, end: data.page.end })
					if (data.type === 'batch-preview') {
						window.previews.push([data.result.sessions.length, Math.round(performance.now() - window.startTime)])
					}
					if (data.type === 'batch-success') {
						const { sessions, failures, view } = data.result
						const largest = sessions.reduce((best, s) => (!best || s.source.size > best.source.size ? s : best), null)
						window.largest = largest
						window.cacheReport = data.result.cache
						// Keep private values inside the isolated page, only compare a digest.
						const digest = async value => {
							const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)))
							return Array.from(new Uint8Array(hash)).join(',')
						}
						window.cardDigests = Promise.all(sessions.map(async s => [
							await digest([s.key, s.source.size, s.source.lastModified]),
							await digest(s)
						]))
						window.directoryRuns.push({
							files: sessions.length,
							failures: failures.length,
							bytes: view.metrics.storage.totalBytes,
							tokens: view.metrics.total.total,
							steps: view.metrics.activity.requestCount,
							priced: view.usage.total.priced,
							usageSteps: view.usage.total.steps,
							elapsedMs: Math.round(performance.now() - window.startTime)
						})
					}
					if (data.type === 'success') {
						window.inferenceCount = data.result.inferredModels.size
						window.snapshotSize = data.snapshot?.size ?? 0
						window.detailRuns.push({
							bytes: data.result.source.size,
							events: data.result.trajectory.length,
							steps: data.result.tokenUsage.samples.length,
							elapsedMs: Math.round(performance.now() - window.startTime)
						})
					}
					if (data.type === 'error') window.failed = true
				})
			}
		}
	})
	await page.goto(baseUrl + '/toolbox/codex-session')
	const drop = page.getByText('将 sessions 文件夹拖到这里')
	await drop.waitFor()
	await page.waitForLoadState('networkidle')
	await drop.scrollIntoViewIfNeeded()
	await page.waitForFunction(() => document.querySelector('input[webkitdirectory]')?.closest('section')?.querySelector('button:enabled'))
	const cdp = await context.newCDPSession(page)

	stage = 'directory import'
	async function drag(target = directory) {
		await drop.scrollIntoViewIfNeeded()
		const rect = await drop.boundingBox()
		await page.evaluate(() => (window.startTime = performance.now()))
		for (const type of ['dragEnter', 'dragOver', 'drop']) {
			await cdp.send('Input.dispatchDragEvent', { type, x: rect.x + 8, y: rect.y + 8, data: { items: [], files: [target], dragOperationsMask: 1 } })
		}
	}
	await drag()
	if (process.env.SESSION_PREVIEW_CHECK) {
		stage = 'interactive preview'
		await page.getByText(/正在导入 · 已就绪/).waitFor({ timeout: 10000 })
		await page.getByRole('combobox', { name: '筛选文件大小' }).click()
		await page.getByRole('option', { name: '≥ 1 MiB', exact: true }).click()
		await button('清除筛选').click()
		await page.getByRole('combobox', { name: 'Session 排序' }).click()
		await page.getByRole('option', { name: '文件从大到小', exact: true }).click()
		await page.getByRole('combobox', { name: 'Session 排序' }).filter({ hasText: '文件从大到小' }).waitFor()
		stage = 'directory import'
	}
	await page.waitForFunction(() => window.directoryRuns.length || window.failed)
	assert.equal(await page.evaluate(() => !!window.failed), false)
	const initial = await page.evaluate(() => window.directoryRuns[0])
	console.log('Import', initial)
	console.log('Partial files and ms', await page.evaluate(() => window.previews.slice(0, 8)))
	console.log('Dashboard ms', await page.evaluate(() => window.dashboardMs))
	assert.ok(initial.bytes >= minBytes && !initial.failures)
	assert.equal(initial.files, sample.count)
	assert.equal(initial.steps, initial.usageSteps)
	stage = 'cold cache'
	const cold = await page.evaluate(() => window.cacheReport)
	let cards = new Map(await page.evaluate(() => window.cardDigests))
	// The selected directory can include the rollout running this very test.
	// Relax equality only for a changed snapshot. Every unchanged file must hit.
	async function checkVersions(run, cache) {
		const current = new Map(await page.evaluate(() => window.cardDigests))
		let reused = 0
		for (const [key, digest] of current) {
			if (!cards.has(key)) continue
			assert.equal(digest, cards.get(key))
			reused++
		}
		assert.equal(run.failures, 0)
		assert.equal(run.steps, run.usageSteps)
		assert.equal(run.files, current.size)
		assert.equal(cache.hits + cache.memory, reused)
		assert.equal(cache.parsed, current.size - reused)
		assert.ok(cache.bytes > 0 && cache.bytes <= 18000000)
		if (reused === cards.size && reused === current.size) {
			assert.deepEqual({ ...run, elapsedMs: 0 }, { ...previous, elapsedMs: 0 })
			assert.equal(cache.bytes, previousBytes)
		}
		cards = current
		previous = run
		previousBytes = cache.bytes
	}
	let previous = initial
	let previousBytes = cold.bytes
	console.log('Cache after import', cold)
	assert.equal(cold.parsed, initial.files)
	assert.ok(cold.bytes > 0 && cold.bytes <= 18000000)
	stage = 'page reload and second directory drop'
	await page.reload()
	await drop.waitFor()
	await page.waitForLoadState('networkidle')
	assert.equal(await page.evaluate(() => window.directoryRuns.length), 0)
	await drag()
	await page.waitForFunction(() => window.directoryRuns.length || window.failed)
	const [warm, report] = await page.evaluate(() => [window.directoryRuns[0], window.cacheReport])
	console.log('Second drop', report, 'ms', warm.elapsedMs)
	assert.equal(report.memory, 0)
	await checkVersions(warm, report)
	stage = 'unchanged refresh'
	for (let n = 1; n <= 3; n++) {
		await page.evaluate(() => (window.startTime = performance.now()))
		await button('刷新').click()
		await page.waitForFunction(n => window.directoryRuns.length > n, n)
		const refreshed = await page.evaluate(() => window.directoryRuns.at(-1))
		await checkVersions(refreshed, await page.evaluate(() => window.cacheReport))
		console.log('Refresh ms', refreshed.elapsedMs)
	}
	if (process.env.SESSION_SEARCH_BENCH) {
		stage = 'cross-session search'
		// Isolate large immutable rollouts from unrelated writers during repeated searches.
		if (process.env.SESSION_SEARCH_BENCH === 'large') {
			assert.ok(sample.eligible)
			await page.getByRole('combobox', { name: '筛选文件大小' }).click()
			await page.getByRole('option', { name: '≥ 1 GiB', exact: true }).click()
			await page.getByPlaceholder('搜索 ' + sample.eligible + ' 份日志').waitFor()
		}
		const input = page.getByRole('searchbox', { name: '跨会话搜索' })
		for (const [mode, first, second] of [
			['文件读取与变更路径', '.ts', '.js'],
			['对话内容', '的', 'a'],
			['工具输入、输出与错误', 'git', 'src']
		]) {
			await page.getByRole('combobox', { name: '搜索范围' }).click()
			await page.getByRole('option', { name: mode, exact: true }).click()
			let baseline
			for (const query of [first, second, first]) {
				await input.fill(query)
				const start = Date.now()
				await button('搜索').click()
				await button('清除结果').waitFor()
				const status = await page.getByRole('region', { name: '跨会话搜索' }).getByRole('status').innerText()
				assert.ok(!status.includes('读取失败'))
				const lines = await page.getByRole('button', { name: /^L[0-9]+$/ }).allTextContents()
				console.log('Search', mode, { elapsedMs: Date.now() - start, links: lines.length })
				if (query === first) {
					if (baseline) assert.deepEqual([lines, status], baseline)
					baseline = [lines, status]
				}
				await button('清除结果').click()
			}
		}
		if (process.env.SESSION_SEARCH_BENCH === 'large') await button('清除筛选').click()
	}
	if (!cacheOnly) {
		assert.ok((await page.evaluate(() => window.largest.source.size)) >= minBytes)
		stage = 'large detail'
		await page.evaluate(() => {
			window.detailRuns = []
			window.summaryMs = undefined
		})
		await page.getByRole('combobox', { name: 'Session 排序' }).click()
		await page.getByRole('option', { name: '文件从大到小', exact: true }).click()
		const largest = page.locator('[data-index="0"] p[title]').first()
		await page.waitForFunction(() => document.querySelector('[data-index="0"] p[title]')?.title === window.largest.key)
		if (process.env.SESSION_READER_CHECK) {
			stage = 'conversation preview'
			const first = page
				.locator('[data-index="0"]')
				.filter({ has: page.locator('p[title]') })
				.first()
			const before = await page.evaluate(() => {
				window.startTime = performance.now()
				window.pages = []
				window.conversationMs = undefined
				return window.auditRequests
			})
			await first.getByRole('button', { name: '对话速览', exact: true }).click()
			await page.locator('[aria-label="对话速览"] article').first().waitFor({ timeout: 8000 })
			const timing = await page.evaluate(() => ({ ms: window.conversationMs, ...window.pages[0] }))
			console.log('First conversation page', timing)
			assert.ok(timing.count > 0 && timing.count <= 12)
			if (!timing.end) {
				await button('继续阅读').click()
				await page.waitForFunction(() => window.pages.length === 2)
				assert.ok(await page.evaluate(() => window.pages[1].through >= window.pages[0].through))
			}
			assert.equal(await page.evaluate(() => window.auditRequests), before)
			await button('返回时间线').click()
			await largest.waitFor()
			await page.evaluate(() => {
				window.summaryMs = undefined
				window.conversationMs = undefined
			})
		}
		stage = 'full detail'
		for (let i = 0; i < 2; i++) {
			await page.evaluate(() => {
				window.auditDomMs = undefined
				window.startTime = performance.now()
			})
			await largest.click()
			await button('返回时间线').waitFor()
			if (!i) {
				console.log('Summary ms', await page.evaluate(() => window.summaryMs))
				if (process.env.SESSION_READER_CHECK) {
					const ms = await page.evaluate(() => window.conversationMs)
					console.log('Audit preview ms', ms)
					assert.ok(ms > 0 && ms < (await page.evaluate(() => window.detailRuns[0].elapsedMs)))
				}
			}
			console.log('Audit DOM ms', await page.evaluate(() => window.auditDomMs))
			if (!i) await button('返回时间线').click()
		}
		const details = await page.evaluate(() => window.detailRuns)
		console.log('Detail', details)
		if (details[0].events <= 60000) assert.equal(details.length, 1)
		assert.equal(details[0].steps, await page.evaluate(() => window.largest.requestCount))
		assert.ok(await page.evaluate(() => window.snapshotSize <= 8 * 1024 ** 2))
		assert.equal(details[0].bytes, await page.evaluate(() => window.largest.decodedBytes))
		assert.equal(
			await page.evaluate(async () => !(await (await navigator.storage.getDirectory()).getDirectoryHandle('codex-session-snapshots').catch(() => null))),
			true
		)
		const hints = await page.evaluate(() => window.inferenceCount)
		if (hints) {
			stage = 'compaction inference display'
			await page.getByLabel('Session 审计视图').getByRole('button', { name: /Token/ }).click()
			const summary = page.locator('summary').filter({ hasText: '步按回合推断模型' })
			await summary.click()
			const rows = summary.locator('..').getByRole('button')
			assert.equal(await rows.count(), hints)
			await rows.first().click()
			await page.getByRole('dialog').getByText(/（按回合推断）/).waitFor()
			await page.getByRole('dialog').getByRole('button', { name: '关闭详情' }).click()
			console.log('Inferred models', hints)
		}
		stage = 'cleanup'
		await button('返回时间线').click()
		await button('清空').click()
		await page.waitForFunction(async () => {
			const root = await navigator.storage.getDirectory()
			const dir = await root.getDirectoryHandle('codex-session-snapshots').catch(() => null)
			return !dir || (await dir.keys().next()).done
		})
		if (process.env.SESSION_DIRECT_CHECK) {
			stage = 'direct single log'
			await page.reload()
			await drop.waitFor()
			await page.waitForLoadState('networkidle')
			await drag(sample.largestPath)
			await page.waitForFunction(() => window.auditDomMs || window.failed)
			const direct = await page.evaluate(() => ({ previewMs: window.conversationMs, domMs: window.auditDomMs, detail: window.detailRuns[0] }))
			assert.ok(direct.detail?.bytes >= minBytes)
			assert.equal(direct.detail.bytes, details[0].bytes)
			assert.equal(direct.detail.events, details[0].events)
			assert.equal(direct.detail.steps, details[0].steps)
			console.log('Direct single log', direct)
		}
	}
	console.log('Local directory verified')
} catch {
	console.error('Local directory check failed during ' + stage)
	process.exitCode = 1
} finally {
	await context.close()
}
