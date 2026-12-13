import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
	const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
	const session = await page.context().newCDPSession(page)
	page.setDefaultTimeout(10000)
	const errors = []
	page.on('pageerror', error => errors.push(error.message))
	const button = name => page.getByRole('button', { name })
	const images = ['planets.webp', 'sdo-sun.webp'].map(name => resolve('public/images/transitions', name))
	const choose = async (trigger, files, key) => {
		const [picker] = await Promise.all([page.waitForEvent('filechooser'), key ? trigger.press(key) : trigger.click()])
		await picker.setFiles(files)
	}
	const drop = async (target, files) => {
		await target.scrollIntoViewIfNeeded()
		const box = await target.boundingBox()
		const data = { items: [], files, dragOperationsMask: 1 }
		for (const type of ['dragEnter', 'dragOver', 'drop']) {
			await session.send('Input.dispatchDragEvent', { type, x: box.x + box.width / 2, y: box.y + box.height / 2, data })
		}
	}
	await page.goto(baseUrl + '/toolbox/face-mask')
	const imageZone = button(/点击、拖拽或粘贴图片/)
	await choose(imageZone, images[0], 'Enter')
	const canvas = page.getByLabel('图片编辑画布').locator('canvas')
	await canvas.waitFor()
	const first = await canvas.elementHandle()
	await choose(button('更换图片'), images[1])
	await first.waitForElementState('hidden')
	await canvas.waitFor()

	await page.goto(baseUrl + '/toolbox/ocr')
	const ocr = button(/点击或拖拽图片/)
	await ocr.waitFor()
	assert.equal(await page.locator('input[type=file]').count(), 1)
	await drop(ocr, images)
	await page.getByText('planets.webp', { exact: true }).waitFor()
	await choose(button('替换图片'), images[1], 'Space')
	await page.getByText('sdo-sun.webp', { exact: true }).waitFor()

	await page.goto(baseUrl + '/toolbox/compress')
	await imageZone.waitFor()
	const active = () => imageZone.evaluate(el => el.hasAttribute('data-dragging'))
	const child = imageZone.locator('span').first()
	const drag = (target, type, kind = 'file') =>
		target.evaluate(
			(el, { type, kind }) => {
				const dataTransfer = new DataTransfer()
				if (kind === 'text') dataTransfer.setData('text/plain', 'text')
				else dataTransfer.items.add(new File(['test'], 'test.png', { type: 'image/png' }))
				const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer })
				el.dispatchEvent(event)
				return event.defaultPrevented
			},
			{ type, kind }
		)
	await drag(imageZone, 'dragenter', 'text')
	assert.equal(await drag(imageZone, 'dragover', 'text'), false)
	assert.equal(await active(), false)
	await drag(imageZone, 'dragenter')
	await drag(child, 'dragenter')
	await drag(imageZone, 'dragleave')
	assert.equal(await active(), true)
	assert.equal(await drag(child, 'dragover'), true)
	await drag(child, 'dragleave')
	assert.equal(await active(), false)
	await drag(imageZone, 'dragenter')
	await page.evaluate(() => window.dispatchEvent(new Event('blur')))
	assert.equal(await active(), false)
	await drop(imageZone, images)
	await page.getByText('图片任务（2）').waitFor()
	assert.equal(await active(), false)

	await page.getByRole('combobox', { name: '压缩类型' }).click()
	await page.getByRole('option', { name: 'Office 压缩', exact: true }).click()
	const office = button(/点击或拖拽 Office/)
	await drop(office, images)
	await page.getByText('请一次选择一个 Office 文档').waitFor()
	const doc = { name: 'test.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('test') }
	await choose(office, doc, 'Space')
	await button('清空').click()
	await choose(office, doc)
	await page.getByText(doc.name, { exact: true }).waitFor()
	assert.equal(await page.locator('input[accept^=".pptx"]').inputValue(), '')

	// Delay only this file's header read while testing drops on a busy tool.
	const finishRead = await office.evaluateHandle(el => {
		const { promise, resolve } = Promise.withResolvers()
		const file = new File(['test'], 'busy.docx')
		file.slice = () => ({ arrayBuffer: () => promise })
		const dataTransfer = new DataTransfer()
		dataTransfer.items.add(file)
		el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
		return () => resolve(new ArrayBuffer(0))
	})
	await page.getByText('busy.docx', { exact: true }).waitFor()
	await button('开始压缩').click()
	await button('取消').waitFor()
	assert.ok(await office.isDisabled())
	assert.ok(await page.locator('input[accept^=".pptx"]').isDisabled())
	await drop(office, images)
	assert.equal(await office.getAttribute('data-dragging'), null)
	await finishRead.evaluate(finish => finish())
	await button('清空').waitFor()
	await page.getByText('busy.docx', { exact: true }).waitFor()
	assert.deepEqual(errors, [])
	console.log('Passed file drop, nested drag, text exclusion, keyboard selection, repeat selection and replacement')
} finally {
	await browser.close()
}
