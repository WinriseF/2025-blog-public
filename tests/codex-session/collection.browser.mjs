import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync, zstdCompressSync } from 'node:zlib'
import { join } from 'node:path'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const log = readFileSync('tests/codex-session/fixtures/basic-rollout.jsonl', 'utf8')
	.replace('echo hello', 'git status; git diff')
	.replace('gpt-test', 'gpt-6-sol')
const mixed = log
	.trim()
	.split('\n')
	.map(line => {
		const row = JSON.parse(line)
		if (row.payload.type === 'custom_tool_call') {
			row.payload.input = "await tools.exec_command({cmd:'cat src/a.ts'}); " + row.payload.input + " await tools.exec_command({cmd:'rg hello src'});"
		}
		return JSON.stringify(row)
	})
	.join('\n')
const zipped = gzipSync(log)
const exec = (call_id, input) => JSON.stringify({ type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id, input } })
const usage = { input_tokens: 150, output_tokens: 30, total_tokens: 180 }
const staleCounter = JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: usage, last_token_usage: usage } } })
const completed = item => JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', turn_id: 'turn-1', item } })
const readOnlyLog =
	log.replace('git status; git diff', 'cat src/a.ts') +
	'\n' +
	staleCounter +
	'\n' +
	exec('define', "store('read', `name => tools.read_file({path:'${load('missing')}'+name})`)") +
	'\n' +
	exec('use', "eval(load('read'))('demo.md')") +
	'\n' +
	JSON.stringify({
		type: 'response_item',
		payload: { type: 'function_call', call_id: 'lost', name: 'write_stdin', arguments: '{"session_id":123,"chars":""}' }
	}) +
	'\n' +
	completed({ type: 'AgentMessage', id: 'async', delivery: 'async', content: [{ type: 'Text', text: '分页消息示例' }] }) +
	'\n' +
	completed({ type: 'FileChange', id: 'edit', status: 'completed', changes: { 'paginated.ts': { type: 'add', content: 'ok' } } })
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
		window.directoryWorkers = new Set()
		window.detailParses = 0
		window.searchWorkers = new Set()
		window.searchFiles = 0
		window.Worker = class extends Worker {
			postMessage(message, ...args) {
				if (message.type === 'query' && window.holdQuery) {
					window.resumeQuery = () => super.postMessage(message, ...args)
					return
				}
				if (message.type === 'parse-batch') window.directoryWorkers.add(this)
				if (message.mode && message.file) {
					window.searchWorkers.add(this)
					window.searchFiles++
				}
				if (message.type === 'parse') window.detailParses++
				return super.postMessage(message, ...args)
			}
		}
		window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('sessions')
	})
	await page.goto(baseUrl + '/toolbox/codex-session')
	assert.equal(assets.size, 0)
	const button = name => page.getByRole('button', { name, exact: true })
	await page.getByText('将 sessions 文件夹拖到这里').waitFor()
	await page.getByText(String.raw`%USERPROFILE%\.codex\sessions`, { exact: true }).waitFor()
	await page.getByText('~/.codex/sessions', { exact: true }).waitFor()
	await page.evaluate(async () => {
		const handle = await (await navigator.storage.getDirectory()).getDirectoryHandle('sessions', { create: true })
		// Simulate an upgrade. Other tools in the shared storage must survive.
		const db = await new Promise((resolve, reject) => {
			const request = indexedDB.open('toolbox-local-files')
			request.onsuccess = () => resolve(request.result)
			request.onerror = () => reject(request.error)
		})
		const tx = db.transaction(['sources', 'session-summaries'], 'readwrite')
		tx.objectStore('sources').put({ id: 'old', handle }, 'codex-session')
		tx.objectStore('sources').put({ id: 'unrelated', handle }, 'other-tool')
		tx.objectStore('session-summaries').put({ source: 'old', path: 'a.jsonl' })
		await new Promise((resolve, reject) => {
			tx.oncomplete = resolve
			tx.onabort = () => reject(tx.error)
		})
		db.close()
	})
	await page.reload()
	await page.getByText('将 sessions 文件夹拖到这里').waitFor()
	await button('选择目录').click()
	const errorsToast = page.locator('[data-sonner-toaster][data-x-position="right"][data-y-position="bottom"] [data-sonner-toast][data-type="error"]')
	await errorsToast.filter({ hasText: '未读到任何文件' }).waitFor()
	await page.evaluate(async () => {
		const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('sessions')
		await dir.getFileHandle('notes.txt', { create: true })
	})
	await button('刷新').click()
	await errorsToast.filter({ hasText: '已扫描 1 个文件，未发现支持的日志格式' }).waitFor()
	assert.equal(assets.size, 0)
	assert.equal(await page.locator('section [role=alert]').count(), 0)
	const total = await page.evaluate(
		async ({ log, mixed, gz }) => {
			const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('sessions')
			await dir.removeEntry('notes.txt')
			let sum = 0
			for (let i = 0; i < 12; i++) {
				const name = 'session-' + i + '.jsonl' + (i === 0 ? '.gz' : '')
				const handle = await dir.getFileHandle(name, { create: true })
				const stream = await handle.createWritable()
				const raw = i === 4 ? mixed : log
				const body = raw.replaceAll('demo', i % 2 === 0 ? 'alpha' : 'beta').replaceAll('2026-01-02', '2026-01-' + String(i + 1).padStart(2, '0'))
				await stream.write(i === 0 ? new Uint8Array(gz) : body + ' '.repeat(i === 4 ? 1024 ** 2 : 768 * 1024 + i * 512))
				await stream.close()
				sum += (await handle.getFile()).size
			}
			return sum
		},
		{ log, mixed, gz: [...zipped] }
	)
	const menu = name => page.getByRole('combobox', { name, exact: true })
	const choose = async (name, label) => {
		await menu(name).evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
		await menu(name).click()
		await page.getByRole('option', { name: label, exact: true }).click()
	}
	await button('选择目录').click()
	const storage = page.getByRole('region', { name: '文件存储' })
	await storage.waitFor()
	assert.ok(assets.has('session.wasm'))
	assert.ok(assets.has('analytics.js'))
	assert.ok(assets.has('timeline-batch.js'))
	const parallel = await page.evaluate(() => navigator.hardwareConcurrency > 2 && (navigator.deviceMemory ?? 8) > 4)
	if (parallel) assert.ok(assets.has('timeline-worker.js'), 'Expected the parallel timeline helper for an import over 8 MiB')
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
	assert.equal(readFileSync(await download.path(), 'utf8'), 'cat src/a.ts\n\ngit status; git diff\n\nrg hello src')
	await page.getByRole('button', { name: /^Token\s*1$/ }).click()
	await page.getByRole('heading', { name: 'API 等价费用估算' }).waitFor()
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
	const left = button('拖动左侧把手调整起点')
	const right = button('拖动右侧把手调整终点')
	await page.getByText(/^12 个 Session ·/).waitFor()
	await left.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
	const leftBox = await left.boundingBox()
	const start = leftBox.x + leftBox.width / 2
	const y = leftBox.y + leftBox.height / 2
	const day = ((await right.boundingBox()).x - leftBox.x) / 11
	// A quick resize followed by a pan. Lose capture before the last movement in each gesture.
	for (const [from, to, expected] of [[0, 6, 6], [8, 4, 2]]) {
		await page.evaluate(() => window.addEventListener('gotpointercapture', e => e.target.releasePointerCapture(e.pointerId), { once: true }))
		await page.mouse.move(start + day * from, y)
		await page.mouse.down()
		await page.mouse.move(start + day * to, y - 4, { steps: 3 })
		await page.mouse.up()
		await page.waitForFunction(([el, x]) => Math.abs(el.getBoundingClientRect().x - x) < 1, [await left.elementHandle(), leftBox.x + expected * day])
	}
	await page.getByText(/^5 个 Session ·/).waitFor()
	assert.ok(Math.abs((await right.boundingBox()).x - leftBox.x - 7 * day) < 1)
	await button('重置').click()
	await page.getByText(/^12 个 Session ·/).waitFor()
	await left.press('ArrowRight')
	await page.getByText(/^10 个 Session ·/).waitFor()
	await right.scrollIntoViewIfNeeded()
	const box = await right.boundingBox()
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
	await page.mouse.down()
	await page.mouse.move(box.x + box.width / 2 - 6, box.y + box.height / 2)
	await page.waitForFunction(([grip, x]) => Math.abs(grip.getBoundingClientRect().x - x) < 1, [await right.elementHandle(), box.x - 6])
	await page.mouse.move(box.x - 100, box.y + box.height / 2, { steps: 4 })
	assert.ok(await page.getByText(/^10 个 Session ·/).isVisible())
	// Keep the selected dates in place even while the Worker is busy.
	await page.evaluate(() => { window.holdQuery = true })
	await page.mouse.up()
	await page.waitForFunction(() => !!window.resumeQuery)
	const snapped = await right.boundingBox()
	assert.ok(snapped.x < box.x - 70)
	await page.evaluate(() => {
		window.holdQuery = false
		window.resumeQuery()
	})
	await page.getByText(/^[1-9] 个 Session ·/).waitFor()
	assert.ok(Math.abs((await right.boundingBox()).x - snapped.x) < 1)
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
		[...zstdCompressSync(readOnlyLog)]
	)
	// A new selection must revalidate the compressed rows independently of the saved handle.
	const cache = async (damage = false) =>
		page.evaluate(async damage => {
			function request(r) {
				return new Promise((resolve, reject) => {
					r.onsuccess = () => resolve(r.result)
					r.onerror = () => reject(r.error)
				})
			}
			const legacy = await request(indexedDB.open('toolbox-local-files'))
			const binding = await request(legacy.transaction('sources').objectStore('sources').get('codex-session'))
			{
				const other = await request(legacy.transaction('sources').objectStore('sources').get('other-tool'))
				const old = await request(legacy.transaction('session-summaries').objectStore('session-summaries').count())
				if (other?.id !== 'unrelated' || old) throw Error('Legacy migration failed')
			}
			legacy.close()
			if (binding) throw Error('Unexpected persistent directory handle')
			const db = await request(indexedDB.open('codex-session-statistics'))
			const tx = db.transaction('statistics', 'readwrite')
			const store = tx.objectStore('statistics')
			const ids = await request(store.getAllKeys())
			if (damage) {
				const records = await request(store.getAll())
				for (const [i, data] of records.entries()) {
					const json = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
					if (json.card.source.name === 'session-2.jsonl') {
						const update = db.transaction('statistics', 'readwrite').objectStore('statistics')
						await request(update.put(new Uint8Array([1, 2, 3]).buffer, ids[i]))
						break
					}
				}
			}
			db.close()
			return ids.length
		}, damage)
	assert.equal(await cache(), 12)
	await button('刷新').click()
	await page.getByText(/^13 个 Session ·/).waitFor()
	assert.ok(assets.has('zstd.wasm'))
	assert.ok((await storage.innerText()).includes('2.0 MiB'))
	assert.equal(await cache(), 14) // both file revisions can be reused until eviction
	assert.equal(await page.evaluate(() => window.directoryWorkers.size), 1)
	await cache(true)
	await button('选择目录').click()
	const stats = page.locator('summary').filter({ hasText: '统计缓存' })
	await stats.click()
	await page.getByText('缓存命中 12 · 内存复用 0 · 新解析 1').waitFor()
	await page.reload()
	await page.getByText('将 sessions 文件夹拖到这里').waitFor()
	await button('选择目录').click()
	await page.getByText(/^13 个 Session ·/).waitFor()
	await stats.click()
	await page.getByText('缓存命中 13 · 内存复用 0 · 新解析 0').waitFor()
	await button('强制重新解析').click()
	await stats.click()
	await page.getByText('缓存命中 0 · 内存复用 0 · 新解析 13').waitFor()
	await button('清空统计缓存').click()
	await page.getByText('已清空统计缓存，当前分析结果保留').waitFor()
	assert.equal(await cache(), 0)
	await stats.click()
	const diagnostics = page.locator('summary').filter({ hasText: '解析诊断' })
	await diagnostics.filter({ hasText: '1 份文件' }).waitFor()
	await diagnostics.click()
	await page.getByText('已识别工具但部分参数未知的 exec 记录 · 1').waitFor()
	await diagnostics.click()
	await choose('筛选文件大小', '≥ 1 MiB')
	await page.getByText(/^1 个 Session ·/).waitFor()
	await diagnostics.waitFor({ state: 'detached' })
	await button('清除筛选').click()
	await page.getByTitle('new.jsonl.zst', { exact: true }).click()
	await diagnostics.click()
	await page.getByText('未关联到原任务的续接调用 · 1').waitFor()
	await page.getByText('已识别工具但部分参数未知的 exec 记录 · 1').waitFor()
	await page.getByRole('button', { name: /^命令\s*0$/ }).click()
	const [readDownload] = await Promise.all([page.waitForEvent('download'), button('导出全部命令').click()])
	assert.equal(readDownload.suggestedFilename(), 'new.commands.txt')
	assert.equal(readFileSync(await readDownload.path(), 'utf8'), 'cat src/a.ts')
	await page.getByRole('button', { name: /^Token\s*2$/ }).click()
	await page.getByText(/日志累计 180 Token/).waitFor()
	await page.getByText(/用量记录存在冲突/).waitFor()
	await page.getByText('330', { exact: true }).first().waitFor()
	assert.equal(await page.getByRole('heading', { name: 'API 等价费用估算' }).count(), 0)
	await button('返回时间线').click()
	const parsed = await page.evaluate(() => window.detailParses)
	await page.getByTitle('new.jsonl.zst', { exact: true }).click()
	await button('返回时间线').click()
	assert.equal(await page.evaluate(() => window.detailParses), parsed)
	await choose('搜索范围', '工具输入、输出与错误')
	await page.getByRole('searchbox', { name: '跨会话搜索' }).fill('cat src/a.ts')
	await button('搜索').click()
	await button('清除结果').waitFor()
	assert.equal(await page.evaluate(() => window.searchFiles), 13)
	await page
		.getByRole('button', { name: /^L[0-9]+$/ })
		.first()
		.click()
	await page.getByLabel('执行记录详情').waitFor()
	await button('返回时间线').click()

	const search = async (query, mode = '工具输入、输出与错误') => {
		await choose('搜索范围', mode)
		await page.getByRole('searchbox', { name: '跨会话搜索' }).fill(query)
		await button('搜索').click()
		await button('清除结果').waitFor()
	}
	for (const [mode, term, count] of [
		['Session ID、路径与项目', 'new.jsonl.zst', 1],
		['对话内容', '创建一个示例文件', 13],
		['对话内容', '分页消息示例', 1],
		['文件读取与变更路径', 'paginated.ts', 1],
		['文件读取与变更路径', 'hello.txt', 13]
	]) {
		await search(term, mode)
		await page
			.getByRole('region', { name: '跨会话搜索' })
			.getByRole('status')
			.filter({ hasText: '命中 ' + count + ' 份' })
			.waitFor()
	}
	await search('git status')
	assert.equal(await page.evaluate(() => window.searchFiles), 13)
	assert.equal(await page.evaluate(() => window.searchWorkers.size), 1)
	await button('释放索引').click()
	await search('cat src/a.ts')
	assert.equal(await page.evaluate(() => window.searchFiles), 26)
	assert.equal(await page.evaluate(() => window.searchWorkers.size), 2)
	await button('清除结果').click()
	const update = async n =>
		page.evaluate(
			async ({ log, n }) => {
				const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('sessions')
				const handle = await dir.getFileHandle('active.jsonl', { create: true })
				const writer = await handle.createWritable()
				await writer.write(log.replaceAll('"total_tokens":150', '"total_tokens":' + n))
				await writer.close()
			},
			{ log, n }
		)
	await update(170)
	await button('自动跟踪').click()
	await page.getByText(/^14 个 Session ·/).waitFor({ timeout: 18000 })
	await button('暂停跟踪').click()
	await update(190)
	await page.getByTitle('active.jsonl', { exact: true }).click()
	await button('返回时间线').waitFor()
	await page.locator('header p[title="190"]').waitFor()
	await button('返回时间线').click()
	await page.locator('span[title="190 Token"]').first().waitFor()
	assert.equal(await page.evaluate(() => window.directoryWorkers.size), 2)
	assert.deepEqual(errors, [])
	// Missing storage must not prevent local analysis.
	await page.addInitScript(() =>
		Object.defineProperty(window, 'indexedDB', {
			get() {
				throw new DOMException('disabled', 'SecurityError')
			}
		})
	)
	await page.reload()
	await page.getByText('将 sessions 文件夹拖到这里').waitFor()
	await button('选择目录').click()
	await page.getByText(/^14 个 Session ·/).waitFor()
	await stats.click()
	await page.getByText(/本地统计缓存不可用/).waitFor()
	assert.deepEqual(errors, [])
	console.log('Session storage OK')
} finally {
	await browser.close()
}
