// Run with a local Markdown file. Compare the same source lines, regardless of scroll-height estimates.
import assert from 'node:assert/strict'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const file = process.argv[2]
assert.ok(file, 'Usage: node tests/markdown-editor/large-memory.mjs <large.md>')
const browser = await chromium.launch({ channel: 'chrome' })
try {
	const page = await browser.newPage({ viewport: { width: 1250, height: 800 } })
	const cdp = await page.context().newCDPSession(page)
	await page.goto(baseUrl + '/toolbox/markdown')
	await page.getByRole('button', { name: '打开文件', exact: true }).waitFor()
	await page.getByLabel('选择文件', { exact: true }).setInputFiles(file)
	await page.waitForFunction(() => document.querySelector('.cm-content')?.cmTile.root.view.viewState.scaler.scale < 1)
	const total = await page.locator('.cm-content').evaluate(root => root.cmTile.root.view.state.doc.lines)
	const targets = [Math.min(680000, Math.floor(total / 2)), Math.min(1200000, total), 1]
	const samples = []
	for (const line of [1, ...targets, ...targets]) {
		await page.locator('.cm-content').evaluate((root, n) => {
			const view = root.cmTile.root.view
			view.dispatch({ selection: { anchor: view.state.doc.line(n).from }, scrollIntoView: true })
		}, line)
		await page.waitForFunction(n => {
			const view = document.querySelector('.cm-content').cmTile.root.view
			const pos = view.state.doc.line(n).from, vp = view.viewport
			const model = view.state.values.find(f => f?.index && Array.isArray(f.blocks))
			return vp.from <= pos && pos <= vp.to && model?.tree.length >= vp.to &&
				model.window.from === vp.from && model.window.to === vp.to
		}, line, { timeout: 120000 })
		await cdp.send('HeapProfiler.collectGarbage')
		const { usedSize } = await cdp.send('Runtime.getHeapUsage')
		const model = await page.locator('.cm-content').evaluate(root => {
			const view = root.cmTile.root.view
			const f = view.state.values.find(value => value?.index && Array.isArray(value.blocks))
			const cold = f.blocks.filter(b => (b.to < f.window.from || b.from > f.window.to) &&
				!(b.from <= f.pinned && f.pinned <= b.to))
			// At most the first quarter window (38 lines) may be kept for the top edge.
			const headEnd = Math.min(view.state.doc.line(38).to, 16 * 1024)
			return { blocks: f.blocks.length, marks: f.marks.size, head: cold.filter(b => b.to <= headEnd).length,
				cold: cold.filter(b => b.to > headEnd).length }
		})
		assert.equal(model.cold, 0, 'Offscreen presentation blocks were retained')
		assert.ok(model.head <= 38, 'Top edge cache exceeded its line budget')
		samples.push({ line, ...model, heapMiB: Math.round(usedSize / 1048576) })
	}
	console.table(samples)
	const firstReturn = samples[3], secondReturn = samples[6]
	assert.equal(secondReturn.blocks, firstReturn.blocks)
	assert.equal(secondReturn.marks, firstReturn.marks)
	assert.ok(secondReturn.heapMiB <= firstReturn.heapMiB * 1.15 + 8, 'Heap continued growing on repeat visits')
} finally {
	await browser.close()
}
