import { expect, test, type Page } from '@playwright/test'

async function openBlankImage(page: Page, width: number, height: number, name: string) {
	await page.goto('/toolbox/face-mask')
	const png = await page.evaluate(([w, h]) => {
		const canvas = document.createElement('canvas')
		canvas.width = w
		canvas.height = h
		return canvas.toDataURL().split(',')[1]
	}, [width, height])
	await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
}

test('fast creation, movement and resizing retain the last visible mouse preview on interruption', async ({ page }) => {
	await openBlankImage(page, 320, 200, 'blank.png')
	await page.getByRole('button', { name: '色块', exact: true }).click()
	await page.getByRole('button', { name: '黑色' }).click()

	const frame = page.getByLabel('图片编辑画布')
	const canvas = frame.locator('canvas')
	const bounds = (await canvas.boundingBox())!
	const alpha = (x = 80, y = 60) => canvas.evaluate((el, [x, y]) =>
		(el as HTMLCanvasElement).getContext('2d')!.getImageData(x, y, 1, 1).data[3], [x, y])
	async function interruptDrag() {
		await frame.dispatchEvent('pointercancel', { pointerType: 'mouse', pointerId: 1 })
		await page.mouse.up()
	}
	await page.mouse.move(bounds.x + bounds.width * 0.1, bounds.y + bounds.height * 0.2)
	await page.mouse.down()
	await page.mouse.move(bounds.x + bounds.width * 0.6, bounds.y + bounds.height * 0.5)
	await expect.poll(() => alpha()).toBe(255)
	await interruptDrag()
	await expect(frame.locator('.outline')).toHaveCount(0)
	expect(await alpha()).toBe(255)
	// Move the existing rectangle half an image width to the right.
	await page.mouse.move(bounds.x + bounds.width * 0.25, bounds.y + bounds.height * 0.3)
	await page.mouse.down()
	await page.mouse.move(bounds.x + bounds.width * 0.75, bounds.y + bounds.height * 0.3)
	await expect.poll(() => alpha(240, 60)).toBe(255)
	await interruptDrag()
	expect(await alpha()).toBe(0)
	expect(await alpha(240, 60)).toBe(255)

	const handle = (await frame.locator('[data-handle=s]').boundingBox())!
	await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
	await page.mouse.down()
	await page.mouse.move(handle.x + handle.width / 2, bounds.y + bounds.height * 0.8)
	await expect.poll(() => alpha(240, 145)).toBe(255)
	await interruptDrag()
	expect(await alpha(240, 145)).toBe(255)

	await page.keyboard.press('Control+z')
	await expect.poll(() => alpha(240, 145)).toBe(0)
	expect(await alpha(240, 60)).toBe(255)
	await page.keyboard.press('Control+z')
	await expect.poll(() => alpha(240, 60)).toBe(0)
	expect(await alpha()).toBe(255)
	await page.keyboard.press('Control+z')
	await expect.poll(() => alpha()).toBe(0)
})

test('imports a transparent image sticker and reuses it after reloading', async ({ page }) => {
	await page.goto('/toolbox/face-mask')
	const png = async (sticker: boolean) => Buffer.from(await page.evaluate(sticker => {
		const canvas = document.createElement('canvas')
		canvas.width = sticker ? 80 : 320
		canvas.height = sticker ? 40 : 200
		const ctx = canvas.getContext('2d')!
		ctx.fillStyle = sticker ? '#ff0000' : '#ffffff'
		ctx.fillRect(0, 0, sticker ? 40 : 320, canvas.height)
		return canvas.toDataURL().split(',')[1]
	}, sticker), 'base64')
	const base = { name: 'base.png', mimeType: 'image/png', buffer: await png(false) }
	const sticker = { name: '透明贴纸.png', mimeType: 'image/png', buffer: await png(true) }
	for (const firstVisit of [true, false]) {
		if (!firstVisit) await page.reload()
		await page.locator('input[type=file]').setInputFiles(base)
		await page.getByRole('button', { name: '表情', exact: true }).click()
		if (firstVisit) {
			const chooser = page.waitForEvent('filechooser')
			await page.getByRole('button', { name: '添加图片贴纸' }).click()
			await (await chooser).setFiles(sticker)
		} else {
			await page.getByRole('button', { name: sticker.name, exact: true }).click()
		}
		await expect(page.getByRole('group', { name: '表情设置' })).toHaveCount(0)
		const canvas = page.getByLabel('图片编辑画布').locator('canvas')
		const box = (await canvas.boundingBox())!
		await page.mouse.move(box.x + box.width / 4, box.y + box.height / 4)
		await page.mouse.down()
		await page.mouse.move(box.x + box.width * 3 / 4, box.y + box.height * 3 / 4)
		await page.mouse.up()
		const pixels = await canvas.evaluate(el => {
			const ctx = (el as HTMLCanvasElement).getContext('2d')!
			return [[100, 80], [190, 80], [100, 55]].map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data))
		})
		expect(pixels).toEqual([[255, 0, 0, 255], [255, 255, 255, 255], [255, 255, 255, 255]])
		if (!firstVisit) {
			await page.getByRole('button', { name: '表情', exact: true }).click()
			await page.getByRole('button', { name: '管理贴纸' }).click()
			await page.getByRole('button', { name: '删除贴纸：' + sticker.name }).click()
			await expect(page.getByText('已从贴纸库删除')).toBeVisible()
			await expect(page.getByRole('button', { name: '删除贴纸：' + sticker.name })).toHaveCount(0)
			expect(await canvas.evaluate(el => Array.from((el as HTMLCanvasElement).getContext('2d')!.getImageData(100, 80, 1, 1).data))).toEqual([255, 0, 0, 255])
			const remaining = await page.evaluate(() => new Promise<number>((resolve, reject) => {
				const open = indexedDB.open('toolbox-image-stickers')
				open.onsuccess = () => {
					const count = open.result.transaction('stickers').objectStore('stickers').count()
					count.onsuccess = () => resolve(count.result)
					count.onerror = () => reject(count.error)
					open.result.close()
				}
				open.onerror = () => reject(open.error)
			}))
			expect(remaining).toBe(0)
			await page.getByRole('button', { name: '表情', exact: true }).click()
			await page.mouse.move(box.x + box.width * 0.05, box.y + box.height * 0.05)
			await page.mouse.down()
			await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.21)
			await page.mouse.up()
			const newlyDrawn = await canvas.evaluate(el => {
				const ctx = (el as HTMLCanvasElement).getContext('2d')!
				return Array.from(ctx.getImageData(18, 24, 1, 1).data)
			})
			expect(newlyDrawn).not.toEqual([255, 0, 0, 255])
		}
	}
})

test('annotates, edits text, and exports the cropped or restored image', async ({ page, context }) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write'])
	await openBlankImage(page, 420, 300, 'annotation.png')
	const button = (name: string) => page.getByRole('button', { name, exact: true })
	const frame = page.getByLabel('图片编辑画布')
	const canvas = frame.locator('canvas')
	const box = (await canvas.boundingBox())!
	const point = (x: number, y: number) => ({ x: box.x + x / 420 * box.width, y: box.y + y / 300 * box.height })
	const drag = async (x: number, y: number, toX: number, toY: number) => {
		const a = point(x, y), b = point(toX, toY)
		await page.mouse.move(a.x, a.y)
		await page.mouse.down()
		await page.mouse.move(b.x, b.y, { steps: 5 })
		await page.mouse.up()
	}
	const click = async (x: number, y: number) => {
		const p = point(x, y)
		await page.mouse.click(p.x, p.y)
	}
	const alpha = (x: number, y: number) => canvas.evaluate((el, [x, y]) =>
		(el as HTMLCanvasElement).getContext('2d')!.getImageData(x, y, 1, 1).data[3], [x, y])

	await button('矩形').click()
	await drag(50, 50, 180, 120)
	expect(await alpha(100, 50)).toBeGreaterThan(0)
	expect(await alpha(100, 90)).toBe(0)
	await button('箭头').click()
	await drag(100, 90, 140, 90)
	expect(await alpha(120, 90)).toBeGreaterThan(0)
	await click(120, 90)
	const tip = (await frame.locator('[data-handle=tip]').boundingBox())!
	await page.mouse.move(tip.x + tip.width / 2, tip.y + tip.height / 2)
	await page.mouse.down()
	const newTip = point(140, 110)
	await page.mouse.move(newTip.x, newTip.y)
	await page.mouse.up()
	expect(await alpha(120, 100)).toBeGreaterThan(0)
	await button('椭圆').click()
	await drag(210, 80, 290, 140)
	expect(await alpha(250, 80)).toBeGreaterThan(0)
	await button('画笔').click()
	await button('蓝色').click()
	await drag(30, 160, 90, 200)
	const penPixel = () => canvas.evaluate(el => Array.from((el as HTMLCanvasElement).getContext('2d')!.getImageData(60, 180, 1, 1).data))
	expect(await penPixel()).toEqual([37, 99, 235, 255])
	await click(60, 180)
	await button('画笔').click()
	await page.getByLabel('自定义颜色').fill('#228855')
	expect(await penPixel()).toEqual([34, 136, 85, 255])
	await button('直线').click()
	await drag(300, 160, 370, 160)
	expect(await alpha(335, 160)).toBeGreaterThan(0)
	await button('荧光笔').click()
	await drag(300, 180, 370, 180)
	expect(await alpha(335, 180)).toBeGreaterThan(0)
	expect(await alpha(335, 180)).toBeLessThan(150)
	await button('序号').click()
	await click(180, 180)
	expect(await alpha(176, 182)).toBeGreaterThan(0)
	await button('文字').click()
	await click(110, 210)
	const input = page.getByRole('textbox', { name: '编辑标注文字' })
	await input.fill('取消')
	await input.press('Escape')
	await expect(input).toHaveCount(0)
	await click(110, 210)
	await input.fill('第一行\n第二行')
	await input.press('Control+Enter')
	const textPoint = point(117, 218)
	await page.mouse.dblclick(textPoint.x, textPoint.y)
	await expect(input).toHaveValue('第一行\n第二行')
	await input.fill('标注 A\n标注 B')
	await button('复制图片').click()
	await expect(input).toHaveCount(0)
	const clipboardImage = () => page.evaluate(async () => {
		const entry = (await navigator.clipboard.read()).find(item => item.types.includes('image/png'))
		if (!entry) return null
		const bitmap = await createImageBitmap(await entry.getType('image/png'))
		const canvas = document.createElement('canvas')
		canvas.width = bitmap.width
		canvas.height = bitmap.height
		const ctx = canvas.getContext('2d')!
		ctx.drawImage(bitmap, 0, 0)
		bitmap.close()
		const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
		return { width: canvas.width, height: canvas.height, ink: pixels.some((c, i) => i % 4 === 3 && c > 0) }
	})
	await expect.poll(clipboardImage).toEqual({ width: 420, height: 300, ink: true })
	await button('裁剪').click()
	await drag(102, 205, 202, 265)
	await button('复制图片').click()
	await expect.poll(clipboardImage).toEqual({ width: 100, height: 60, ink: true })
	await button('撤销').click()
	await button('复制图片').click()
	await expect.poll(clipboardImage).toMatchObject({ width: 420, height: 300 })
	await button('重做').click()
	const download = page.waitForEvent('download')
	await button('下载图片').click()
	const file = await download
	expect(file.suggestedFilename()).toMatch(/^annotation-privacy\./)
	const stream = (await file.createReadStream())!
	const chunks: Buffer[] = []
	for await (const chunk of stream) chunks.push(chunk)
	const dimensions = await page.evaluate(async bytes => {
		const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
		const size = [bitmap.width, bitmap.height]
		bitmap.close()
		return size
	}, Array.from(Buffer.concat(chunks)))
	expect(dimensions).toEqual([100, 60])
})

test('narrow editor exposes grouped tools and can undo a touch annotation', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
	const page = await context.newPage()
	try {
		await openBlankImage(page, 240, 160, 'mobile.png')
		const button = (name: string) => page.getByRole('button', { name, exact: true })
		await button('标注').tap()
		await button('序号').tap()
		await button('黄色').tap()
		const canvas = page.getByLabel('图片编辑画布').locator('canvas')
		const box = (await canvas.boundingBox())!
		await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
		const alpha = () => canvas.evaluate(el => (el as HTMLCanvasElement).getContext('2d')!.getImageData(120, 80, 1, 1).data[3])
		expect(await alpha()).toBe(255)
		await button('撤销').tap()
		expect(await alpha()).toBe(0)
		await button('更多操作').tap()
		await expect(button('裁剪')).toBeVisible()
		await expect(button('下载图片')).toBeVisible()
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
	} finally { await context.close() }
})

test('text selection follows the painted glyphs after typing, resizing and editing', async ({ page }) => {
	await openBlankImage(page, 700, 700, 'text.png')
	await page.getByRole('button', { name: '文字', exact: true }).click()
	const frame = page.getByLabel('图片编辑画布')
	const canvas = frame.locator('canvas')
	const origin = (await canvas.boundingBox())!
	const x = origin.x + origin.width / 3, y = origin.y + origin.height / 3
	await page.mouse.click(x, y)
	const input = page.getByLabel('编辑标注文字')
	await input.fill('好')
	await input.press('Control+Enter')
	await page.mouse.click(x + 5, y + 5)
	const selection = frame.locator('.outline')
	async function checkEdges() {
		const box = (await selection.boundingBox())!
		const ink = await canvas.evaluate(el => {
			const { width, height } = el
			const pixels = el.getContext('2d')!.getImageData(0, 0, width, height).data
			let left = width, top = height, right = 0, bottom = 0
			for (let i = 3; i < pixels.length; i += 4) {
				if (pixels[i] < 16) continue
				const x = (i >> 2) % width, y = Math.floor((i >> 2) / width)
				left = Math.min(left, x)
				top = Math.min(top, y)
				right = Math.max(right, x + 1)
				bottom = Math.max(bottom, y + 1)
			}
			return [left, top, right, bottom]
		})
		const scale = origin.width / 700
		const edges = [box.x - origin.x, box.y - origin.y, box.x + box.width - origin.x, box.y + box.height - origin.y]
		edges.forEach((edge, i) => expect(Math.abs(edge - ink[i] * scale)).toBeLessThanOrEqual(2))
	}
	await checkEdges()
	const handle = (await frame.locator('[data-handle=se]').boundingBox())!
	await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
	await page.mouse.down()
	await page.mouse.move(handle.x + 30, handle.y + 22)
	await page.mouse.up()
	await checkEdges()
	const box = (await selection.boundingBox())!
	await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
	await input.fill('好\n\ngyp')
	await input.press('Control+Enter')
	await checkEdges()
})
