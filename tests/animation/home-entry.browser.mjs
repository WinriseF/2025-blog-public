import assert from 'node:assert/strict'
import { baseUrl, chromium } from '../database/browser-helpers.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
	const page = await browser.newPage({ reducedMotion: 'no-preference' })
	// Inspect the server-rendered cards before any Next.js code can hydrate them.
	const scripts = Promise.withResolvers()
	await page.route('**/_next/**/*.js*', async route => {
		await scripts.promise
		await route.continue()
	})
	await page.goto(baseUrl, { waitUntil: 'commit' })
	const core = page.locator('.core-card')
	const initial = await core.evaluate(el => {
		const style = getComputedStyle(el)
		return [style.animationPlayState, style.opacity, style.scale]
	})
	scripts.resolve()
	await page.unrouteAll({ behavior: 'wait' })
	assert.deepEqual(initial, ['paused', '0', '0.6'])
	await page.locator('[aria-label="打开世界时钟"]').waitFor()
	await page.locator('a[href^="/blog/"]').first().waitFor()
	const delays = await page.evaluate(() =>
		['.core-card', 'a[href="/"]', 'img[alt="wall art"]', '[aria-label="打开世界时钟"]', 'a[href^="/blog/"]'].map(
			selector => getComputedStyle(document.querySelector(selector).closest('.card-enter')).animationDelay
		)
	)
	assert.deepEqual(delays, ['0.1s', '0.2s', '0.3s', '0.4s', '0.8s'])
	assert.equal(await core.evaluate(el => getComputedStyle(el).opacity), '1')

	// The mounted navigation keeps its entrance across client-side route changes.
	const nav = page.locator('.card-enter:has(a[href="/"])')
	await page.locator('a[href="/about"]').first().click()
	await page.waitForURL('**/about')
	assert.equal(await nav.evaluate(el => getComputedStyle(el).animationName), 'card-enter')

	// A direct visit to the same route keeps the original subtle entrance.
	await page.reload({ waitUntil: 'domcontentloaded' })
	assert.deepEqual(
		await nav.evaluate(el => {
			const style = getComputedStyle(el)
			return [style.animationName, style.animationDelay, style.animationDuration]
		}),
		['nav-enter', '0.1s', '0.38s']
	)

	await page.setViewportSize({ width: 390, height: 844 })
	await page.goto(baseUrl, { waitUntil: 'domcontentloaded' })
	await core.waitFor()
	assert.equal(await core.evaluate(el => getComputedStyle(el).animationDelay), '0s')
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await page.reload({ waitUntil: 'domcontentloaded' })
	assert.equal(await core.evaluate(el => getComputedStyle(el).animationName), 'none')
} finally {
	await browser.close()
}
