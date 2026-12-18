import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync, zstdCompressSync } from 'node:zlib'
import { join } from 'node:path'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const photo = 'data:image/webp;base64,' + readFileSync('public/images/gallery/window-light.webp').toString('base64')
const sample = readFileSync('tests/codex-session/fixtures/basic-rollout.jsonl', 'utf8')
	.trim()
	.split('\n')
	.map(s => JSON.parse(s))
sample[2].payload.content.push({ type: 'input_image', image_url: photo }, { type: 'input_image', image_url: png })
const longName = 'mcp__codex_apps__example__list_project_workspace_documents'
sample.push({ type: 'response_item', payload: { type: 'function_call', name: longName, call_id: 'long', arguments: '{}' } })
sample[5].payload.output[0].text += '中文输出'.repeat(80000)
sample.splice(8, 0, { type: 'response_item', payload: { type: 'reasoning', encrypted_content: 'a'.repeat(12000) } })
const buffer = Buffer.from(sample.map(r => JSON.stringify(r)).join('\r\n'))
const browser = await chromium.launch({ channel: 'chrome' })
try {
	for (const mobile of [false, true]) {
		const page = await browser.newPage({
			viewport: mobile ? { width: 390, height: 860 } : { width: 1340, height: 960 },
			isMobile: mobile,
			hasTouch: mobile,
			reducedMotion: 'reduce'
		})
		page.setDefaultTimeout(8000)
		const errors = []
		page.on('pageerror', e => {
			errors.push(e.message)
			console.error(e.message)
		})
		await page.addInitScript(
			theme => {
				localStorage.setItem('blog-pinned-theme', theme)
				window.showOpenFilePicker = undefined
			},
			mobile ? 'noon' : 'night'
		)
		const button = name => page.getByRole('button', { name, exact: true })
		async function open(name, data) {
			await page.goto(baseUrl + '/toolbox/codex-session', { waitUntil: 'load' })
			const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button('选择文件').click()])
			await chooser.setFiles({ name, mimeType: 'application/octet-stream', buffer: data })
			await page.getByLabel('Session 执行轨迹', { exact: true }).waitFor()
		}
		const shot = async id => {
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
			if (process.env.TRACE_SHOTS)
				await page
					.locator('section')
					.filter({ has: button('检查并导出') })
					.last()
					.screenshot({ path: join(process.env.TRACE_SHOTS, 'archive-' + (mobile ? 'mobile' : 'desktop') + '-' + id + '.png') })
		}
		const download = async btn => {
			const [artifact] = await Promise.all([page.waitForEvent('download'), btn.click()])
			return readFileSync(await artifact.path())
		}
		try {
			if (mobile) await open('rollout-test.jsonl', buffer)
			else await open('rollout-test.jsonl.zst', zstdCompressSync(buffer))
			await button('归档').click()
			await button('检查并导出').waitFor()
			await shot('audit')
			if (!mobile) {
				const track = page.getByRole('group', { name: /执行时间轴/ })
				await track.scrollIntoViewIfNeeded()
				// Check the position in the same event turn, before a deferred render can catch up.
				const offsets = await track.evaluate(el => {
					const { left, top, width } = el.getBoundingClientRect()
					const cursor = el.querySelector('[aria-hidden=true]')
					return [0.2, 0.8, 0.45, 0.15].map(fraction => {
						const clientX = left + width * fraction
						el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX, clientY: top + 3 }))
						return Math.abs(cursor.getBoundingClientRect().left - clientX)
					})
				})
				assert.ok(offsets.every(n => n < 1))
				const tooltip = page.getByRole('tooltip')
				await track.locator('[data-bar][data-kind=user]').first().hover()
				await tooltip.getByText(/创建一个示例文件/).waitFor()
				await track.hover({ position: { x: 15, y: 3 } })
				await tooltip.waitFor({ state: 'hidden' })
				await button('归档').hover()
				assert.equal(await track.locator('[aria-hidden=true]').isVisible(), false)
			}
			const combo = name => page.getByRole('combobox', { name })
			const bounds = await page.getByRole('combobox').evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()))
			assert.equal(bounds.length, 3)
			assert.ok(bounds.every(b => Math.abs(b.width - bounds[0].width) < 1 && b.y === bounds[0].y))
			await combo('筛选工具').click()
			const option = page.getByRole('option', { name: longName })
			await option.waitFor()
			if (process.env.TRACE_SHOTS)
				await page
					.getByRole('listbox', { name: '筛选工具' })
					.screenshot({ path: join(process.env.TRACE_SHOTS, 'archive-' + (mobile ? 'mobile' : 'desktop') + '-menu.png') })
			assert.ok(await option.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth))
			await option.click()
			assert.equal(await combo('筛选工具').innerText(), longName)
			assert.equal(await page.locator('[aria-label=归档记录] [data-kind] button').count(), 1)
			assert.ok(Math.abs((await combo('筛选工具').boundingBox()).width - bounds[1].width) < 1)
			await combo('最小记录大小').click()
			await combo('最小记录大小').press('End')
			await combo('最小记录大小').press('Enter')
			assert.match(await combo('最小记录大小').innerText(), /MiB/)
			await combo('筛选回合').click()
			await page.getByRole('option', { name: 'Turn 1', exact: true }).click()
			await button('清除筛选').click()
			assert.equal(await combo('筛选工具').innerText(), '全部工具')
			assert.equal(await combo('筛选回合').innerText(), '全部回合')
			assert.equal(await combo('最小记录大小').innerText(), '全部大小')
			await button('检查并导出').click()
			const dialog = page.getByRole('dialog', { name: '归档检查' })
			await dialog.waitFor()
			assert.equal(await dialog.getByText(/审计结果有变化/).count(), 0)
			await button('返回调整').click()
			await button('图片 2').click()
			await button('移除筛选内图片').click()
			await page.getByText(/移除媒体 2 份/).waitFor()
			await button('保留筛选内图片').click()
			await page.getByText(/移除媒体 0 份/).waitFor()
			await button('清除筛选').click()
			await button('深度精简').click()
			await button('检查并导出').waitFor()
			await shot('deep')
			await button('调整规则').click()
			await page.getByRole('combobox', { name: '工具输出超过' }).click()
			await page.getByRole('option', { name: '32 KiB' }).click()
			await button('调整规则').click()
			await button('图片 2').click()
			await button('调整规则').click()
			await button('保留筛选内记录').click()
			await page.getByText(/移除媒体 0 份/).waitFor()
			await button('移除筛选内图片').click()
			await button('调整规则').click()
			await page.locator('[data-kind=user] button').first().click()
			const inspector = page.getByLabel('裁剪详情')
			await inspector.locator('img').evaluate(img => img.decode())
			await shot('photo')
			await button('下一个附件').click()
			await inspector.getByLabel('保留此附件').check()
			await button('检查并导出').waitFor()
			await shot('image')
			await button('对比').click()
			await inspector
				.locator('pre')
				.first()
				.getByText(/内嵌媒体已裁剪/)
				.waitFor()
			await button('关闭详情').click()
			await button('清除筛选').click()
			await button('原始记录').click()
			await page.getByRole('button', { name: /^活动/ }).first().click()
			await button('归档').click()
			await page.getByText(/移除媒体 1 份/).waitFor()
			await page.getByLabel('Gzip', { exact: true }).check()
			await button('检查并导出').click()
			await dialog.waitFor()
			const gz = await download(dialog.getByRole('button', { name: /下载/ }))
			const output = gunzipSync(gz).toString()
			assert.ok(
				output.includes(png) &&
					!output.includes(photo) &&
					output.includes('内嵌媒体已裁剪') &&
					output.includes('已省略') &&
					!output.includes('encrypted_content')
			)
			await button('返回调整').click()
			assert.deepEqual(gunzipSync(await download(button('原件 Gzip'))), buffer)
			assert.match((await download(button('仅对话 MD'))).toString(), /创建一个示例文件/)
			await open('test.audit-compact.jsonl.gz', gz)
			await page
				.getByText(/创建一个示例文件/)
				.first()
				.waitFor()
			assert.deepEqual(errors, [])
			console.log('Archive passed', mobile ? 'mobile' : 'desktop')
		} catch (error) {
			console.log((await page.locator('body').innerText()).slice(-1100))
			throw error
		}
		await page.close()
	}
} finally {
	await browser.close()
}
