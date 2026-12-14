import assert from 'node:assert/strict'
import { baseUrl, chromium } from '../database/browser-helpers.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
	const page = await browser.newPage({ reducedMotion: 'reduce' })
	const errors = []
	page.on('pageerror', error => errors.push(error.message))
	page.on('console', message => {
		if (message.type() === 'error' && /hydration|encountered a script tag/i.test(message.text())) errors.push(message.text())
	})
	await page.goto(baseUrl + '/about?effect=meteor', { waitUntil: 'domcontentloaded' })
	const glow = page.locator('[data-time-atmosphere] canvas').first()
	const meteor = page.locator('[data-ambient-effect="meteor"]')
	const clicks = page.locator('main + div.fixed > canvas')
	await glow.waitFor()
	await page.mouse.click(10, 10)
	assert.equal(await meteor.count(), 0)
	assert.equal(await clicks.count(), 0)

	await page.emulateMedia({ reducedMotion: 'no-preference' })
	await meteor.waitFor()
	assert.equal(await clicks.count(), 0)
	await page.mouse.click(10, 10)
	assert.equal(await clicks.count(), 1)
	await page.mouse.click(12, 12, { clickCount: 4 })
	assert.equal(await clicks.count(), 3)
	await clicks.last().waitFor({ state: 'hidden' })
	await page.mouse.click(14, 14)
	assert.equal(await clicks.count(), 3)

	await page.emulateMedia({ reducedMotion: 'reduce' })
	await meteor.waitFor({ state: 'detached' })
	await clicks.first().waitFor({ state: 'detached' })
	await glow.waitFor()

	// The same server HTML must hydrate with either saved theme, regardless of server time.
	for (const theme of ['night', 'noon']) {
		await page.evaluate(name => localStorage.setItem('blog-pinned-theme', name), theme)
		await page.goto(baseUrl + '/', { waitUntil: 'domcontentloaded' })
		const stars = page.locator('.core-card > div[aria-hidden="true"] > canvas')
		await stars.first().waitFor()
		assert.equal(await page.locator('html').getAttribute('data-time-theme'), theme)
		assert.equal(await stars.count(), theme === 'night' ? 2 : 1)
	}
	assert.deepEqual(errors, [])
} finally {
	await browser.close()
}
