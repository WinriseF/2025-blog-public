// Run with the GitLab CHANGELOG through the tool's file picker.
import assert from 'node:assert/strict'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const file = process.argv[2]
assert.ok(file, 'Usage: dense-list-scroll.mjs <GitLab-CHANGELOG.md>')
const browser = await chromium.launch({ channel: 'chrome' })
const watchdog = setTimeout(() => browser.close(), 45000)
try {
	const page = await browser.newPage({ viewport: { width: 1682, height: 896 } })
	await page.goto(baseUrl + '/toolbox/markdown')
	await page.getByRole('button', { name: '打开文件', exact: true }).waitFor()
	await page.getByLabel('选择文件', { exact: true }).setInputFiles(file)
	await page.waitForFunction(() => document.querySelector('.cm-content')?.cmTile.root.view.state.doc.lines > 10000)
	for (const fraction of [0.012, 0.017, 0.98, 0.012, 0.55]) {
		await page.evaluate(async ratio => {
			if (ratio === 0.55) {
				window.scrollTo(0, document.documentElement.scrollHeight * 0.85)
				await new Promise(requestAnimationFrame)
			}
			window.scrollTo(0, document.documentElement.scrollHeight * ratio)
		}, fraction)
		await page.waitForFunction(() => {
			const view = document.querySelector('.cm-content').cmTile.root.view
			const field = view.state.values.find(f => f?.window && f?.blocks)
			return field.tree.length >= view.viewport.to && field.window.from === view.viewport.from &&
				field.window.to === view.viewport.to && [0.2, 0.8].every(ratio =>
					document.elementFromPoint(innerWidth / 2, innerHeight * ratio)?.closest('.cm-line')) &&
				[...view.contentDOM.querySelectorAll('.cm-line a')].some(link => {
					const box = link.getBoundingClientRect()
					return box.bottom > 0 && box.top < innerHeight
				})
		}, null, { timeout: 8000 })
		const result = await page.evaluate(async () => {
			const view = document.querySelector('.cm-content').cmTile.root.view
			let lastWindow = view.viewport, lastChange = performance.now(), frames = 0
			const start = lastChange
			while (performance.now() - start < 2400) {
				await new Promise(requestAnimationFrame)
				if (lastWindow.from !== view.viewport.from || lastWindow.to !== view.viewport.to) lastChange = performance.now()
				lastWindow = view.viewport
				frames++
			}
			return { frames, stable: performance.now() - lastChange, line: view.state.doc.lineAt(lastWindow.from).number,
				fraction: view.state.doc.lineAt(lastWindow.from).number / view.state.doc.lines }
		})
		console.log(`Seek ${(fraction * 100).toFixed(1)}% reached window starting at line ${result.line}, stable for ${Math.round(result.stable)} ms`)
		assert.ok(result.frames > 24 && result.stable >= 2000, 'Viewport kept moving after the scrollbar stopped')
		assert.ok(Math.abs(result.fraction - fraction) < 0.06, 'Seek landed at the wrong part of the changelog')
	}
	// Sample the text under the reader's eye. A stable scrollY can still hide a backwards jump.
	await page.mouse.move(750, 420)
	for (const [delta, pause, start] of [[-1250, 0, 0.012], [1600, 0], [950, 0, 0.55], [-1250, 0], [-2600, 0], [65, 45]]) {
		if (start) {
			await page.evaluate(ratio => scrollTo(0, document.documentElement.scrollHeight * ratio), start)
			await page.waitForTimeout(400)
		}
		await page.evaluate(() => {
			const view = document.querySelector('.cm-content').cmTile.root.view
			window.wheelSamples = []
			function sample() {
				const y = innerHeight / 2, row = document.elementFromPoint(innerWidth / 2, y)?.closest('.cm-line')
				if (row) {
					const box = row.getBoundingClientRect()
					const line = view.state.doc.lineAt(view.posAtDOM(row)).number + (y - box.top) / box.height
					wheelSamples.push({ line, y: scrollY, raw: row.textContent.includes(']('), link: !!row.querySelector('a') })
				} else wheelSamples.push(null)
				window.wheelFrame = requestAnimationFrame(sample)
			}
			sample()
		})
		for (let i = 0; i < 20; i++) {
			await page.mouse.wheel(0, delta)
			if (pause) await page.waitForTimeout(pause)
		}
		await page.waitForTimeout(350)
		const samples = await page.evaluate(() => {
			cancelAnimationFrame(wheelFrame)
			return wheelSamples
		})
		assert.ok(samples.every(Boolean), 'A gap appeared during the wheel gesture')
		assert.ok((samples.at(-1).line - samples[0].line) * Math.sign(delta) > 5, 'Wheel made no progress')
		for (let i = 1; i < samples.length; i++) {
			assert.ok((samples[i].line - samples[i - 1].line) * Math.sign(delta) >= -1, `Wheel ${delta}: line ${samples[i - 1].line} at ${samples[i - 1].y} bounced to ${samples[i].line} at ${samples[i].y}`)
			assert.ok((samples[i].y - samples[i - 1].y) * Math.sign(delta) >= -1, 'Scrollbar bounced')
		}
		assert.ok(pause ? samples.some(s => s.link) : samples.some(s => s.raw), 'Unexpected layout while scrolling')
		await page.waitForFunction(() => {
			const v = document.querySelector('.cm-content').cmTile.root.view
			return v.state.values.some(f => f?.window?.from === v.viewport.from && f.window.to === v.viewport.to)
		})
	}
	await page.evaluate(() => { window.originalMarkdown = document.querySelector('.cm-content').cmTile.root.view.state.doc })
	await page.mouse.click(475, 442)
	await page.keyboard.insertText('edit-check')
	await page.waitForFunction(() => document.querySelector('.cm-content').cmTile.root.view.state.doc.length === originalMarkdown.length + 10)
	await page.keyboard.press('ControlOrMeta+z')
	assert.ok(await page.evaluate(() => document.querySelector('.cm-content').cmTile.root.view.state.doc.eq(originalMarkdown)))
} finally {
	clearTimeout(watchdog)
	await browser.close()
}
