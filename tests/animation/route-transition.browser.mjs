// Run against next dev so the article route isn't prefetched before the click.
import assert from 'node:assert/strict'
import { baseUrl, chromium } from '../database/browser-helpers.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
	const page = await browser.newPage({ reducedMotion: 'no-preference' })
	page.setDefaultTimeout(12000)
	const stage = page.locator('[data-active][data-spread]')
	const planets = stage.locator(':scope > div > div')
	const markdown = Promise.withResolvers()
	await page.route('**/blogs/**/index.md*', async route => {
		const response = await route.fetch()
		await markdown.promise
		await route.fulfill({ response })
	})
	await page.route('**/blog/**', async route => {
		const response = await route.fetch()
		await planets.nth(2).waitFor()
		await route.fulfill({ response })
	})
	await page.goto(baseUrl, { waitUntil: 'domcontentloaded' })
	await page.locator('a[href^="/blog/"]').first().click()
	const first = await planets.first().elementHandle()
	await page.waitForURL('**/blog/**')
	await planets.nth(7).waitFor()
	assert.ok(await first.evaluate(node => node.isConnected), 'route commit restarted the planets')

	// Finish while the planets are spreading, before the delayed label fades in.
	await page.locator('[data-active="true"][data-spread="true"]').waitFor()
	markdown.resolve()
	await page.locator('[data-active="false"][data-spread="true"]').waitFor()
	const opacity = await stage.evaluate(node => getComputedStyle(node.lastElementChild).opacity)
	assert.equal(opacity, '0', 'slow message flashed on exit')
	await stage.waitFor({ state: 'detached' })
} finally {
	await browser.close()
}
