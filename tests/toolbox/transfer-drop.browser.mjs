import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const origin = process.env.TRANSFER_TEST_URL || baseUrl
const browser = await chromium.launch({ channel: 'chrome' })
const folder = mkdtempSync(join(tmpdir(), 'toolbox-drop-'))
try {
	const files = [
		['行程安排.txt', '周六 09:00 集合，10:00 徒步出发。'],
		['旅行清单.md', '# 旅行清单\n- 水壶\n- 雨衣\n- 相机'],
		['费用明细.csv', '项目,金额\n车票,80\n门票,30']
	].map(([name, content]) => {
		const path = join(folder, name)
		writeFileSync(path, content)
		return path
	})
	for (const mobile of [false, true]) {
		const page = await browser.newPage({
			viewport: mobile ? { width: 390, height: 910 } : { width: 1280, height: 960 },
			deviceScaleFactor: mobile ? 2 : 1.5,
			hasTouch: mobile,
			isMobile: mobile,
			reducedMotion: 'reduce'
		})
		page.setDefaultTimeout(10000)
		const errors = []
		page.on('pageerror', error => errors.push(error.message))
		await page.addInitScript(
			theme => {
				localStorage.setItem('blog-pinned-theme', theme)
				window.showSaveFilePicker = undefined
			},
			mobile ? 'night' : 'noon'
		)
		if (process.env.TRANSFER_ZIP_MODULE)
			await page.route('**/zip.js@*/index.min.js', route =>
				route.fulfill({ path: process.env.TRANSFER_ZIP_MODULE, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } })
			)
		const ui = await dropTestControls(page, mobile)
		await checkRelay(ui, files)
		if (!mobile) await checkDisconnectedChat(ui, files[0])
		await checkZip(ui, files)
		assert.deepEqual(errors, [])
		console.log('Passed relay and ZIP file drops at', page.viewportSize().width)
		await page.close()
	}
} finally {
	await browser.close()
	rmSync(folder, { recursive: true, force: true })
}

async function dropTestControls(page, mobile) {
	const button = name => page.getByRole('button', { name, exact: true })
	const text = name => page.getByText(name, { exact: true })
	const shot = async name => {
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
		if (!process.env.DRAG_SHOTS || !name) return
		await page.evaluate(async () => {
			await document.fonts.ready
			const avatar = document.querySelector('img[alt="avatar"]')
			if (avatar) await avatar.decode().catch(() => {})
		})
		await page.screenshot({ path: join(process.env.DRAG_SHOTS, name + '.png'), animations: 'disabled', fullPage: true })
	}
	const session = await page.context().newCDPSession(page)
	const active = page.locator('[data-dragging=true]')
	const drop = async (target, files, highlight) => {
		await target.scrollIntoViewIfNeeded()
		const box = await target.boundingBox()
		const data = { items: [], files, dragOperationsMask: 1 }
		const dispatch = type => session.send('Input.dispatchDragEvent', { type, x: box.x + box.width / 2, y: box.y + box.height / 2, data })
		await dispatch('dragEnter')
		await dispatch('dragOver')
		await active.waitFor()
		if (highlight && !mobile) await shot(highlight)
		await dispatch('drop')
		await active.waitFor({ state: 'detached' })
	}
	return { page, mobile, button, text, shot, drop }
}

async function checkRelay({ page, mobile, button, text, shot, drop }, files) {
	const images = ['gallery/window-light.webp', 'transitions/planets.webp', 'transitions/sdo-sun.webp'].map(name => resolve('public/images', name))
	await page.goto(origin + '/t')
	await drop(text('拖放文件到这里'), [images[0]], '01-快传文件-拖拽高亮')
	await text(basename(images[0])).waitFor()
	await shot(mobile ? '05-快传文件-手机' : '02-快传文件-选择完成')
	await button('发送图文').click()
	const editor = page.getByLabel('图文内容')
	const draft = '选了三张背景图，看看你喜欢哪一张？'
	await editor.fill(draft)
	assert.equal(await editor.evaluate(el => el.tagName), 'TEXTAREA')
	await drop(editor, images, '03-快传图文-拖拽高亮')
	const previews = page.locator('button[aria-label^="预览第"] img')
	await previews.nth(2).waitFor()
	await previews.evaluateAll(items => Promise.all(items.map(img => img.decode())))
	assert.equal(await editor.inputValue(), draft)
	await shot(mobile ? '06-快传图文-手机' : '04-快传图文-添加完成')
	await drop(editor, files)
	await text('请添加非空的图片文件，其他格式请使用文件发送').waitFor()
	assert.equal(await previews.count(), 3)
	await button('改为发送文件').click()
	await drop(text(basename(images[0])), files)
	await text('每次只能发送一个文件').waitFor()
	await text('拖放文件到这里').waitFor()
	const input = page.getByLabel('选择要发送的文件')
	await input.setInputFiles({ name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) })
	await text('请选择非空文件').waitFor()
	for (let i = 0; i < 2; i++) {
		await input.setInputFiles(files[0])
		await text(basename(files[0])).waitFor()
		assert.equal(await input.inputValue(), '')
		await button('移除文件').click()
	}
}

async function checkDisconnectedChat({ page, button }, file) {
	await button('局域网互传').click()
	const chat = page.getByPlaceholder('连接后可发送')
	await chat.waitFor()
	for (const name of ['发送文件', '发送图片']) {
		assert.ok(await button(name).isDisabled())
	}

	// Simulate the file chooser returning after the connection closed.
	const picker = page.getByLabel('选择聊天文件')
	await picker.setInputFiles(file)
	assert.equal(await picker.inputValue(), '')
	const effect = await chat.evaluate(el => {
		const dataTransfer = new DataTransfer()
		dataTransfer.items.add(new File(['test'], 'test.txt'))
		dataTransfer.dropEffect = 'copy'
		for (const type of ['dragenter', 'dragover', 'drop']) {
			el.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }))
		}
		return dataTransfer.dropEffect
	})
	assert.equal(effect, 'none')
	assert.equal(await page.locator('[data-dragging=true]').count(), 0)
	assert.equal(await page.getByText('请先选择已连接设备').count(), 0)
}

async function checkZip({ page, mobile, button, text, shot, drop }, files) {
	async function download(label) {
		const [file] = await Promise.all([page.waitForEvent('download'), button(label).click()])
		return file
	}

	await page.goto(origin + '/toolbox/zip')
	const pack = text('选择要打包的内容')
	await drop(pack, files, '10-ZIP-打包拖拽高亮')
	for (const file of files) await text(basename(file)).first().waitFor()
	await shot(mobile ? '14-ZIP-手机打包' : '11-ZIP-打包文件列表')
	if (mobile) await button('打包设置').click()
	const archive = join(folder, mobile ? '手机旅行资料.zip' : '周末旅行资料.zip')
	const packed = await download('生成 ZIP')
	await packed.saveAs(archive)

	await page.reload()
	await button('解压').click()
	const unpack = text('打开压缩包')
	await drop(unpack, [archive], '12-ZIP-解压拖拽高亮')
	for (const file of files) await text(basename(file)).first().waitFor()
	await shot(mobile ? '15-ZIP-手机解压' : '13-ZIP-解压文件列表')
	for (const file of files) {
		const extracted = await download('保存 ' + basename(file))
		assert.deepEqual(readFileSync(await extracted.path()), readFileSync(file))
	}
	await page.reload()
	await drop(pack, [folder])
	await page.getByText(/请用「选择文件夹」打开目录。|请拖入文件。/).waitFor()
	await button('解压').click()
	await drop(unpack, files)
	await text('每次打开一个 ZIP 文件。').waitFor()
	await unpack.waitFor()
}
