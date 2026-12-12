// Start Next with NEXT_PUBLIC_TRANSFER_API_BASE set to the local test origin.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from '../database/browser-helpers.mjs'

const origin = process.env.TRANSFER_TEST_URL || 'http://localhost:2025'
const browser = await chromium.launch({ channel: 'chrome' })
const sample = readFileSync('public/images/transitions/planets.webp')
const photo = (buffer = sample) => ({ name: '截图.webp', mimeType: 'image/webp', buffer })

try {
	for (const width of [390, 1280, 320]) {
		const page = await browser.newPage({ viewport: { width, height: 890 }, hasTouch: width < 640, isMobile: width < 640 })
		page.setDefaultTimeout(10000)
		const errors = []
		page.on('pageerror', error => errors.push(error.message))
		await page.addInitScript(theme => localStorage.setItem('blog-pinned-theme', theme), width === 390 ? 'night' : 'noon')
		const chunks = []
		let meta
		if (process.env.TRANSFER_ZIP_MODULE)
			await page.route('**/zip.js@*/index.min.js', route =>
				route.fulfill({ path: process.env.TRANSFER_ZIP_MODULE, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } })
			)
		await page.route('**/api/transfer/**', route => {
			const req = route.request()
			const action = new URL(req.url()).pathname.split('/').pop()
			const reply = json => route.fulfill({ json })
			if (action === 'create') {
				meta = req.postDataJSON()
				return reply({ code: 'ABC234', uploadUrls: meta.chunks.map(({ index }) => ({ index, url: origin + '/api/transfer/' + index })) })
			}
			if (action === 'complete' || action === 'meta') return reply({ ...meta, status: 'ready' })
			if (action === 'open')
				return reply({
					...meta,
					chunks: meta.chunks.map(chunk => ({ ...chunk, url: origin + '/api/transfer/' + chunk.index })),
					receipt: { id: 'test', token: 'test' }
				})
			if (action === 'received') return reply({ nextIndex: null })
			if (req.method() === 'PUT') {
				chunks[Number(action)] = req.postDataBuffer()
				return route.fulfill({ status: 200 })
			}
			return route.fulfill({ body: chunks[Number(action)] })
		})
		const click = locator => (width < 640 ? locator.tap() : locator.click())
		const button = name => page.getByRole('button', { name, exact: true })
		const preview = page.getByRole('button', { name: /预览第/ })
		const area = page.getByLabel('图文内容')
		const input = page.getByLabel('选择要发送的图片')
		const check = async state => {
			await page.waitForFunction(() => {
				const buttons = document.querySelectorAll('button[aria-label^="预览第"]')
				return buttons.length && Array.from(buttons).every(button => button.querySelector('img')?.naturalWidth)
			})
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
			if (process.env.TRANSFER_SHOTS) await page.screenshot({ path: process.env.TRANSFER_SHOTS + '/' + state + width + '.png', fullPage: true })
		}
		await page.goto(origin + '/t')
		await click(button('发送图文'))
		await area.fill('旅行照片')
		await input.setInputFiles([photo(), photo(readFileSync('public/images/transitions/sdo-sun.webp'))])
		await area.evaluate(async el => {
			const image = await (await fetch('/images/gallery/window-light.webp')).blob()
			for (const action of ['paste', 'drop', 'paste']) {
				const data = new DataTransfer()
				data.items.add(new File([image], '风景.webp', { type: 'image/webp' }))
				const init = { bubbles: true, cancelable: true, clipboardData: data, dataTransfer: data }
				el.dispatchEvent(action === 'paste' ? new ClipboardEvent(action, init) : new DragEvent(action, init))
				await new Promise(resolve => requestAnimationFrame(resolve))
			}
		})
		assert.equal(await preview.count(), 5)
		assert.equal(await area.inputValue(), '旅行照片')
		const thumbnails = () => preview.locator('img').evaluateAll(items => items.map(img => img.src))
		const before = await thumbnails()
		await click(button('移除第 3 张图片'))
		assert.deepEqual(
			await thumbnails(),
			before.filter((_, index) => index !== 2)
		)
		await assert.rejects(
			page.evaluate(url => fetch(url), before[2]),
			/Failed to fetch/
		)
		await area.fill('旅行照片，原图都在这里。')
		await click(button('改为发送文件'))
		await click(button('发送图文'))
		assert.equal(await preview.count(), 4)
		await check('draft')
		await click(button('预览第 1 张图片'))
		await click(button('下一张'))
		await page.getByText('2 / 4', { exact: true }).waitFor()
		await click(button('关闭图片预览'))
		await input.setInputFiles(Array.from({ length: 6 }, () => photo()))
		assert.equal(await preview.count(), 4)
		await input.setInputFiles(photo(Buffer.alloc(8 * 1024 ** 2)))
		assert.equal(await preview.count(), 4)
		await input.setInputFiles(Array.from({ length: 5 }, () => photo()))
		assert.equal(await preview.count(), 9)
		await check('full')
		await page.locator('#relay-send-password').fill('secret123')
		const submit = page.locator('button[type=submit]')
		if (width === 1280) {
			let pending
			await page.route(
				'**/api/transfer/create',
				route => {
					pending = route
				},
				{ times: 1 }
			)
			await Promise.all([page.waitForRequest('**/api/transfer/create'), click(submit)])
			await click(button('取消传输'))
			await pending.abort()
			await button('取消传输').waitFor({ state: 'hidden' })
			assert.equal(await preview.count(), 9)
			assert.equal(await area.inputValue(), '旅行照片，原图都在这里。')
		}
		await click(submit)
		await page.getByText('发送完成', { exact: true }).waitFor()
		await page.getByText('传输已取消', { exact: true }).waitFor({ state: 'hidden', timeout: 1500 })
		assert.equal(meta.kind, 'message')
		assert.equal(chunks.length, 1)
		await click(button('接收'))
		await page.locator('#relay-open-password').fill('secret123')
		await click(button('接收并销毁入口'))
		await page.getByText('接收完成', { exact: true }).waitFor()
		assert.equal(await page.getByLabel('接收到的文字').inputValue(), '旅行照片，原图都在这里。')
		assert.equal(await preview.count(), 9)
		await check('received')
		const [file] = await Promise.all([page.waitForEvent('download'), click(button('下载第 1 张图片'))])
		assert.deepEqual(readFileSync(await file.path()), sample)
		if (width === 1280) {
			const [zip] = await Promise.all([page.waitForEvent('download'), click(button('下载全部图片'))])
			assert.equal(zip.suggestedFilename(), 'images.zip')
			if (process.env.TRANSFER_SHOTS) await zip.saveAs(process.env.TRANSFER_SHOTS + '/images.zip')
		}
		await click(button('再次接收'))
		assert.equal(await preview.count(), 0)
		if (width === 1280) {
			await click(button('发送'))
			await click(button('再次发送'))
			const contents = Buffer.from('plain file')
			await page.getByLabel('选择要发送的文件').setInputFiles({ name: 'file.txt', mimeType: 'text/plain', buffer: contents })
			await page.locator('#relay-send-password').fill('secret123')
			await click(submit)
			await page.getByText('发送完成', { exact: true }).waitFor()
			assert.equal(meta.kind, 'file')
			await click(button('接收'))
			await page.locator('#relay-open-password').fill('secret123')
			const [download] = await Promise.all([page.waitForEvent('download'), click(button('接收并销毁入口'))])
			assert.deepEqual(readFileSync(await download.path()), contents)
		}
		assert.deepEqual(errors, [])
		console.log('Passed transfer', width)
		await page.close()
	}
} finally {
	await browser.close()
}
