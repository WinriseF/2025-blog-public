import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtempSync, writeFileSync, appendFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

function log() {
	const lines = []
	const add = (type, payload) => lines.push(JSON.stringify({ timestamp: new Date(1700000000000 + lines.length * 900).toISOString(), type, payload }))
	const message = (role, text) => add('response_item', { type: 'message', role, content: [{ type: 'input_text', text }] })
	add('session_meta', { id: 'demo', cwd: '/demo/workspace' })
	message('developer', '工作区指令 · 仅在项目目录内操作，提交前检查变更。' + ' '.repeat(400) + '指令结束')
	for (let turn = 1; turn <= 42; turn++) {
		const turn_id = 'turn-' + turn
		add('event_msg', { type: 'task_started', turn_id })
		add('turn_context', { turn_id, model: 'gpt-test', cwd: '/demo/workspace' })
		message('user', turn === 1 ? '分析一下首页的渲染性能，看看哪些组件可以优化。' : '继续检查第 ' + turn + ' 个模块的加载情况')
		message('assistant', '我先检查 **页面入口** 和相关组件，再对照构建配置。')
		add('response_item', {
			type: 'custom_tool_call',
			name: 'exec',
			call_id: 'batch' + turn,
			input: "await Promise.all([tools.exec_command({cmd:'ls -la src/app'}),tools.exec_command({cmd:'cat package.json'})])"
		})
		add('response_item', { type: 'custom_tool_call_output', call_id: 'batch' + turn, output: 'Script completed\n package file ' + turn })
		add('token_usage_record', { turn_id, response_id: 'first' + turn, usage: { input_tokens: 432, output_tokens: 78, total_tokens: 510 } })
		add('response_item', {
			type: 'function_call',
			name: 'exec_command',
			call_id: 'cmd' + turn,
			arguments: JSON.stringify({ cmd: 'rg "useEffect" src/components' })
		})
		add('response_item', { type: 'function_call_output', call_id: 'cmd' + turn, output: 'Process exited with code 0\nResult-' + turn + '-only' })
		add('token_usage_record', { turn_id, response_id: 'second' + turn, usage: { input_tokens: 789, output_tokens: 123, total_tokens: 912 } })
		message('assistant', '检查完成。\n\n- 首屏只需要加载导航和文章列表。\n- 可以延迟加载图片预览组件。')
		add('token_usage_record', { turn_id, response_id: 'third' + turn, usage: { input_tokens: 498, output_tokens: 82, total_tokens: 580 } })
		add('event_msg', { type: 'task_complete', turn_id, duration_ms: 10987 })
	}
	return Buffer.from(lines.join('\n'))
}
const browser = await chromium.launch({ channel: 'chrome' })
const folder = mkdtempSync(join(tmpdir(), 'session-trajectory-'))
const path = join(folder, 'rollout-active.jsonl')
try {
	for (const mobile of [false, true]) {
		const page = await browser.newPage({
			viewport: mobile ? { width: 390, height: 850 } : { width: 1340, height: 960 },
			isMobile: mobile,
			hasTouch: mobile,
			reducedMotion: 'reduce'
		})
		page.setDefaultTimeout(12000)
		const errors = []
		page.on('pageerror', e => {
			errors.push(e.message)
			console.error(e.message)
		})
		await page.addInitScript(
			theme => {
				localStorage.setItem('blog-pinned-theme', theme)
				window.showOpenFilePicker = undefined
			},
			mobile ? 'noon' : 'night'
		)
		await page.goto(baseUrl + '/toolbox/codex-session', { waitUntil: 'load' })
		const panel = page.getByLabel('Session 执行轨迹', { exact: true })
		const button = name => panel.getByRole('button', { name, exact: true })
		const shot = async id => {
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
			if (process.env.TRACE_SHOTS)
				await panel.screenshot({ path: join(process.env.TRACE_SHOTS, 'trace-' + (mobile ? 'mobile' : 'desktop') + '-' + id + '.png'), animations: 'disabled' })
		}
		const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: '选择文件', exact: true }).click()])
		if (mobile) await chooser.setFiles({ name: 'rollout-demo.jsonl', mimeType: 'application/x-ndjson', buffer: log() })
		else {
			writeFileSync(path, Buffer.concat([Buffer.from('\ufeff'), log()]))
			await chooser.setFiles(path)
		}
		await panel.waitFor()
		await panel.scrollIntoViewIfNeeded()
		await panel.getByText('Turn 1', { exact: true }).waitFor()
		await shot('start')
		if (!mobile) {
			// A running session can append to its rollout between import and the first inspection.
			appendFileSync(path, '\n' + JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'later-message' } }))
			await panel.locator('[data-kind=system] button').first().click()
			await panel
				.locator('aside pre')
				.getByText(/指令结束/)
				.waitFor()
			assert.equal(await panel.locator('aside [role=alert]').count(), 0)
			await button('原始记录').click()
			await panel
				.locator('aside pre')
				.getByText(/工作区指令/)
				.waitFor()
			await button('关闭详情').click()
		}
		await panel.locator('[data-kind=assistant] button').first().click()
		await panel.locator('aside').getByText('页面入口', { exact: true }).waitFor()
		await button('原始记录').click()
		await panel
			.locator('aside pre')
			.getByText(/response_item/)
			.waitFor()
		await button('关闭详情').click()
		await button('调用').click()
		assert.equal(await panel.locator('[data-kind=tool] button').count(), 0)
		await button('调用').click()
		await button('子调用').click()
		assert.equal(await panel.locator('[data-kind=subtool] button').count(), 0)
		await button('子调用').click()
		await panel.locator('[data-kind=subtool] button').first().click()
		await button('输入').click()
		await panel
			.locator('aside pre')
			.getByText(/ls -la src/)
			.waitFor()
		await shot('inspect')
		await button('关闭详情').click()
		await button('回合').click()
		assert.equal(await panel.locator('[data-kind=user] button').count(), 0)
		await button('回合').click()
		await button('耗时').click()
		assert.equal(await button('耗时').getAttribute('aria-pressed'), 'true')
		await button('耗时').click()
		const search = panel.getByRole('searchbox')
		await search.fill('Result-39-only')
		await panel.getByText('Turn 39', { exact: true }).waitFor()
		await panel.locator('[data-kind=tool] button').first().click()
		await button('输出').click()
		await panel
			.locator('aside pre')
			.getByText(/Result-39-only/)
			.waitFor()
		await button('关闭详情').click()
		await search.fill('')
		await button('全屏查看').click()
		await shot('full')
		await button('退出全屏').click()
		if (!mobile) {
			const track = panel.getByRole('group').first()
			const box = await track.boundingBox()
			await page.mouse.move(box.x + 100, box.y + 14)
			await page.mouse.wheel(0, -350)
			await button('恢复全览').waitFor()
			await page.mouse.down()
			await page.mouse.move(box.x + 220, box.y + 14, { steps: 8 })
			await page.mouse.up()
			await panel.getByText(/选中 \d+ 条记录/).waitFor()
			await button('放大选区').click()
			await button('恢复全览').click()
			await panel.locator('[data-bar][data-kind=user]').last().click()
			await panel.getByRole('button', { name: /Turn 42/ }).waitFor()
			await panel
				.locator('aside pre')
				.getByText(/第 42 个模块/)
				.waitFor()
			await button('关闭详情').click()
		}
		await page.getByText('活动统计与耗时分析').click()
		await page.getByText('工具类别', { exact: true }).waitFor()
		assert.deepEqual(errors, [])
		await page.close()
		console.log('Trajectory passed', mobile ? 'mobile' : 'desktop')
	}
} finally {
	await browser.close()
	rmSync(folder, { recursive: true, force: true })
}
