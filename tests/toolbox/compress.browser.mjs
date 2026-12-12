import assert from 'node:assert/strict'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
	for (const width of [1440, 640, 390, 320]) {
		const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch: width < 640, isMobile: width < 640 })
		page.setDefaultTimeout(8000)
		const errors = []
		page.on('pageerror', err => errors.push(err.message))
		await page.addInitScript(name => localStorage.setItem('blog-pinned-theme', name), width === 390 ? 'noon' : 'night')
		await page.goto(baseUrl + '/toolbox/compress', { waitUntil: 'domcontentloaded' })
		const combo = name => page.getByRole('combobox', { name, exact: true })
		const select = async (name, option) => {
			await combo(name).click()
			const item = page.getByRole('option', { name: option, exact: true })
			await item.waitFor()
			await item.click()
			await page.getByRole('listbox').waitFor({ state: 'hidden' })
		}
		async function check(state) {
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), state + width)
			if (process.env.COMPRESS_SHOTS) await page.screenshot({ path: process.env.COMPRESS_SHOTS + '/' + state + width + '.png', fullPage: true })
		}
		await combo('压缩类型').waitFor()
		await page.waitForTimeout(600)
		await check('image')
		await select('图片压缩方案', '更高画质')
		await select('选择图片输出格式', '自动选择')
		await select('选择自动格式策略', '优先最小体积')
		await check('auto')
		await select('选择图片输出格式', 'JPEG')
		await page.locator('input[type=color]').waitFor()
		await page.locator('input[accept^="image/"]').setInputFiles('public/images/transitions/planets.webp')
		await page.getByText('planets.webp', { exact: true }).first().waitFor()
		await check('jpeg')
		if (width < 640) {
			const actions = page.getByRole('button', { name: '移除 planets.webp' }).locator('..')
			const tops = await actions.locator('button').evaluateAll(items => items.map(item => item.getBoundingClientRect().top))
			assert.equal(new Set(tops).size, 1)
		}
		await select('压缩类型', 'Office 压缩')
		await select('Office 图片压缩方案', '更小体积')
		await page.locator('input[accept^=".pptx"]').setInputFiles({
			name: '示例.pptx',
			mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
			buffer: Buffer.from('test')
		})
		const start = page.getByRole('button', { name: '开始压缩', exact: true })
		assert.ok(await start.isEnabled())
		await check('office')
		if (width >= 640) {
			const center = locator =>
				locator.evaluate(el => {
					const rect = el.getBoundingClientRect()
					return rect.top + rect.height / 2
				})
			assert.ok(Math.abs((await center(combo('Office 图片压缩方案'))) - (await center(start))) < 2)
		}
		await page.getByRole('button', { name: '清空', exact: true }).click()
		assert.ok(await start.isDisabled())
		await select('压缩类型', '视频压缩')
		await check('video')
		if (width === 1440 || width === 390) {
			const bytes = await page.evaluate(async () => {
				const canvas = document.createElement('canvas')
				canvas.width = 320
				canvas.height = 180
				const ctx = canvas.getContext('2d')
				const recorder = new MediaRecorder(canvas.captureStream(24), { mimeType: 'video/webm;codecs=vp8' })
				const chunks = []
				recorder.ondataavailable = e => chunks.push(e.data)
				const stopped = new Promise(resolve => (recorder.onstop = resolve))
				recorder.start()
				for (let i = 0; i < 24; i++) {
					ctx.fillStyle = 'hsl(' + i * 10 + ' 90% 50%)'
					ctx.fillRect(0, 0, 320, 180)
					await new Promise(r => setTimeout(r, 45))
				}
				recorder.stop()
				await stopped
				return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()))
			})
			await page
				.locator('input[accept^="video/"]')
				.setInputFiles({ name: 'long-file-name-'.repeat(8) + '.webm', mimeType: 'video/webm', buffer: Buffer.from(bytes) })
			await select('视频压缩方案', '自定义')
			await select('选择视频处理性能', '稳定单路')
			await check('custom')
		}
		await select('压缩类型', '图片压缩')
		assert.equal(await combo('图片压缩方案').innerText(), '更高画质')
		assert.equal(await combo('选择图片输出格式').innerText(), 'JPEG')
		assert.deepEqual(errors, [])
		console.log(width, 'passed')
		await page.close()
	}
} finally {
	await browser.close()
}
