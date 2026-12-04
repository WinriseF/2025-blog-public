// Pass the actual large Markdown file as the first argument. Open it through the normal file picker.
import assert from 'node:assert/strict'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const file = process.argv[2]
assert.ok(file, 'Usage: node tests/markdown-editor/large-scroll.mjs <large.md>')
const browser = await chromium.launch({ channel: 'chrome' })
try {
	const page = await browser.newPage({ viewport: { width: 1250, height: 800 } })
	const errors = []
	page.on('pageerror', error => errors.push(error.message))
	await page.goto(baseUrl + '/toolbox/markdown')
	await page.locator('.cm-content').waitFor()
	await page.getByLabel('选择文件', { exact: true }).setInputFiles(file)
	await page.waitForFunction(() => document.querySelector('.cm-content')?.cmTile.root.view.viewState.scaler.scale < 1)

	await page.evaluate(() => {
		const root = document.querySelector('.cm-content'), view = root.cmTile.root.view
		const frames = window.scrollFrames = []
		function sample() {
			const hit = document.elementFromPoint(innerWidth / 2, innerHeight / 2)
			let tile = view.docView.tile.nearest(hit)
			while (tile?.parent && !tile.parent.isBlock()) tile = tile.parent
			const gap = !!hit?.closest('.cm-gap')
			// A folded table or disclosure represents a source range. Movement within that range is valid.
			const range = !gap && tile && (tile.isLine() || tile.isWidget())
				? [tile.posAtStart, tile.posAtEnd].map(pos => view.state.doc.lineAt(pos).number)
				: null
			frames.push({ y: scrollY, range, gap })
			window.scrollFrame = requestAnimationFrame(sample)
		}
		sample()
	})

	await page.mouse.move(625, 400)
	for (const [delta, pause] of [[350, 55], [1200, 55], [2200, 12]]) {
		for (let i = 0; i < 20; i++) {
			await page.mouse.wheel(0, delta)
			await page.waitForTimeout(pause)
		}
	}
	await page.waitForTimeout(1000)
	assert.ok(await page.evaluate(() => scrollY > 40000), 'The wheel gesture failed to advance the document')
	// A scrollbar seek must eventually render the selected window even when the editor has no focus.
	await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight * 0.63))
	await page.waitForFunction(() => {
		const view = document.querySelector('.cm-content').cmTile.root.view
		return view.state.doc.lineAt(view.viewport.from).number > view.state.doc.lines / 2
	})
	await page.waitForFunction(() => {
		const view = document.querySelector('.cm-content').cmTile.root.view
		return view.state.values.some(field => field?.context?.parser && field.tree.length >= view.viewport.to)
	}, null, { timeout: 60000 })
	await page.waitForTimeout(500)
	const frames = await page.evaluate(() => {
		cancelAnimationFrame(window.scrollFrame)
		return window.scrollFrames
	})
	let worst = 0
	for (let i = 1; i < frames.length; i++) {
		const prev = frames[i - 1], next = frames[i]
		if (!prev.range || !next.range || prev.y !== next.y) continue
		worst = Math.max(worst, next.range[0] - prev.range[1], prev.range[0] - next.range[1])
	}
	assert.ok(frames.filter(frame => frame.range).length > 30, 'Expected samples of visible editor content')
	assert.ok(worst < 10, `Content jumped ${worst} source lines at a stationary scroll offset`)
	assert.deepEqual(errors, [])
	console.log(`Checked ${frames.length} frames. Largest stationary jump was ${worst} source lines.`)
} finally {
	await browser.close()
}
