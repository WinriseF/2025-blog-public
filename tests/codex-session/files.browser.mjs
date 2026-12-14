import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium, baseUrl } from '../database/browser-helpers.mjs'

const root = '/workspace/2025-blog-public'
const folder = 'src/app/toolbox/codex-session'
const file = root + '/' + folder + '/session-detail.tsx'
const records = [
	{ type: 'session_meta', payload: { id: 'demo', cwd: root } },
	{ type: 'turn_context', payload: { turn_id: 'turn-1', cwd: root } },
	{
		type: 'response_item',
		payload: {
			type: 'function_call',
			name: 'exec_command',
			call_id: 'read',
			arguments: JSON.stringify({
				cmd:
					'cat ' + folder + '/{activity-view,session-detail,activity-waterfall}.tsx .project-wiki/{INDEX.md,modules/codex-session.md} AGENTS.md /tmp/extra.ts'
			})
		}
	},
	{ type: 'response_item', payload: { type: 'function_call_output', call_id: 'read', output: 'Process exited with code 0' } },
	{
		type: 'event_msg',
		payload: {
			type: 'patch_apply_end',
			success: true,
			call_id: 'patch',
			changes: {
				[file]: { type: 'update', unified_diff: '@@ -1 +1,2 @@\n-old\n+new\n+more' },
				[folder + '/archive/archive-view.tsx']: { type: 'add', unified_diff: '+new' },
				[folder + '/activity-view.tsx']: { type: 'delete', unified_diff: '-old' },
				[folder + '/old.ts']: { type: 'update', move_path: folder + '/trajectory/timeline-layout.ts' }
			}
		}
	}
]
const buffer = Buffer.from(records.map(r => JSON.stringify(r)).join('\n'))
const browser = await chromium.launch({ channel: 'chrome' })
try {
	for (const mobile of [false, true]) {
		const page = await browser.newPage({
			viewport: mobile ? { width: 390, height: 860 } : { width: 1340, height: 980 },
			isMobile: mobile,
			hasTouch: mobile,
			reducedMotion: 'reduce'
		})
		page.setDefaultTimeout(6000)
		const errors = []
		page.on('pageerror', e => errors.push(e.message))
		page.on('console', msg => {
			if (msg.type() === 'error' && msg.text().includes('props object')) errors.push(msg.text())
		})
		await page.addInitScript(
			theme => {
				localStorage.setItem('blog-pinned-theme', theme)
				window.showOpenFilePicker = undefined
			},
			mobile ? 'noon' : 'night'
		)
		const button = name => page.getByRole('button', { name, exact: true })
		await page.goto(baseUrl + '/toolbox/codex-session', { waitUntil: 'load' })
		const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button('选择文件').click()])
		await chooser.setFiles({ name: 'rollout-files.jsonl', mimeType: 'application/x-ndjson', buffer })
		await page.getByRole('button', { name: /^文件/ }).click()
		const view = page.getByRole('region', { name: '文件审计', exact: true })
		const shot = async label => {
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
			if (process.env.TRACE_SHOTS)
				await view.screenshot({ path: join(process.env.TRACE_SHOTS, 'files-' + (mobile ? 'mobile' : 'desktop') + '-' + label + '.png') })
		}
		await button('文件树').waitFor()
		await shot('tree')
		await button('全部 9').waitFor()
		await view.getByText(folder, { exact: true }).waitFor()
		await view.getByText('项目外文件', { exact: true }).waitFor()
		await button('全部折叠').click()
		assert.equal(await view.getByText('session-detail.tsx', { exact: true }).count(), 0)
		const search = view.getByRole('searchbox')
		await search.fill('old.ts')
		await view.getByText('timeline-layout.ts', { exact: true }).waitFor()
		await button('清除文件搜索').click()
		await view.getByText('timeline-layout.ts', { exact: true }).waitFor({ state: 'hidden' })
		await button('全部展开').click()
		await button('查看读取记录 ' + file).click()
		await page.getByText('读取记录', { exact: true }).waitFor()
		await button('关闭详情').click()
		await button('查看变更 ' + file).click()
		await page.getByRole('button', { name: /补丁 1/ }).click()
		await page.getByRole('dialog', { name: file + ' 的全部补丁' }).waitFor()
		await button('关闭全部补丁').click()
		await button('关闭详情').click()
		await button('修改 4').click()
		await shot('changes')
		await view.getByRole('combobox').click()
		await page.getByRole('option', { name: '新增', exact: true }).click()
		await view.getByText('archive-view.tsx', { exact: true }).waitFor()
		assert.equal(await view.getByText('session-detail.tsx', { exact: true }).count(), 0)
		await button('读取 7').click()
		await button('平级列表').click()
		await view.getByText(file, { exact: true }).waitFor()
		await button('文件树').click()
		await view.getByText(folder, { exact: true }).click()
		assert.equal(await view.getByText('session-detail.tsx', { exact: true }).count(), 0)
		assert.deepEqual(errors, [])
		console.log('File tree passed', mobile ? 'mobile' : 'desktop')
		await page.close()
	}
} finally {
	await browser.close()
}
