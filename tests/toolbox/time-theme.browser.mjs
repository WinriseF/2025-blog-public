import assert from 'node:assert/strict'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
	const home = await context.newPage()
	const tools = await context.newPage()
	const errors = []
	for (const page of [home, tools]) {
		page.setDefaultTimeout(10000)
		page.on('pageerror', error => errors.push(error.message))
		page.on('console', message => {
			if (message.type() === 'error' && /hydration|flushSync/i.test(message.text())) errors.push(message.text())
		})
		await page.clock.setFixedTime(new Date(2026, 5, 1, 12))
	}
	const button = (page, name) => page.getByRole('button', { name, exact: true })
	const pin = page => page.getByRole('switch', { name: '固定主题' })
	const checkTheme = (page, name) => page.locator(`html[data-time-theme="${name}"]:not(.time-theme-transitioning)`).waitFor()
	await Promise.all([home.goto(baseUrl), tools.goto(baseUrl + '/toolbox')])
	await button(home, '主题设置').click()
	const motions = locator => locator.evaluate(el => el.getAnimations({ subtree: true }).filter(animation => animation instanceof CSSAnimation).length)
	for (const label of ['清晨', '正午', '日落', '夜晚']) {
		const option = button(home, `切换到${label}主题`)
		await option.hover()
		assert.ok((await motions(option)) >= 2, label)
	}
	await home.emulateMedia({ reducedMotion: 'reduce' })
	const dawn = button(home, '切换到清晨主题')
	await dawn.hover()
	assert.equal(await motions(dawn), 0)
	await home.emulateMedia({ reducedMotion: 'no-preference' })
	await button(home, '切换到夜晚主题').click()
	await checkTheme(home, 'night')
	await checkTheme(tools, 'noon')
	await button(home, '恢复自动').click()
	await checkTheme(home, 'noon')
	await button(home, '切换到夜晚主题').click()
	await checkTheme(home, 'night')
	await pin(home).click()
	await checkTheme(tools, 'night')
	await home.reload()
	await button(home, '主题设置').click()
	assert.equal(await pin(home).getAttribute('aria-checked'), 'true')
	await checkTheme(home, 'night')
	await tools.bringToFront()
	await tools.locator('a[href="/"]').first().hover()
	const appearance = button(tools, '外观设置')
	await appearance.hover()
	assert.equal(await motions(appearance), 2)
	await appearance.click()
	await button(tools, '切换到日落主题').click()
	await checkTheme(tools, 'sunset')
	await checkTheme(home, 'sunset')
	assert.equal(await home.evaluate(() => localStorage.getItem('blog-pinned-theme')), 'sunset')
	await pin(tools).click()
	await checkTheme(home, 'noon')
	await checkTheme(tools, 'noon')
	assert.equal(await home.evaluate(() => sessionStorage.getItem('blog-time-theme')), null)
	await tools.setViewportSize({ width: 390, height: 844 })
	await tools.waitForFunction(() => {
		const rect = document.querySelector('[role="dialog"][aria-label="外观设置"]')?.getBoundingClientRect()
		return rect && rect.left >= 12 && rect.right <= innerWidth - 12
	})
	await tools.clock.setFixedTime(new Date(2026, 5, 1, 20))
	await tools.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
	await checkTheme(tools, 'night')
	assert.deepEqual(errors, [])
} finally {
	await browser.close()
}
