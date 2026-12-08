import { expect, test } from '@playwright/test'

test('fast creation, movement and resizing retain the last visible mouse preview on interruption', async ({ page }) => {
	await page.goto('/toolbox/face-mask')
	const png = await page.evaluate(() => {
		const canvas = document.createElement('canvas')
		canvas.width = 320
		canvas.height = 200
		return canvas.toDataURL().split(',')[1]
	})
	await page.locator('input[type=file]').setInputFiles({ name: 'blank.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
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
