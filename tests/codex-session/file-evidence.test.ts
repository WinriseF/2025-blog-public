import { describe, expect, it } from 'vitest'
import { call, detail, patch } from './fixtures'

function shell(cmd: string, shell = 'bash') {
	return call(cmd, 'exec_command', { cmd, shell })
}
async function auditFiles(...records: unknown[]) {
	return (await detail(records, true)).fileAudit
}

describe('file evidence', async () => {
	it('把一条 Shell 读取命令中的花括号列表拆为独立文件，操作次数不变', async () => {
		const audit = await auditFiles(
			{ type: 'turn_context', payload: { cwd: '/repo' } },
			shell('cat src/{activity-waterfall,activity-view,session-detail}.tsx; sed -n "1,20p" src/{session-detail.tsx,trajectory/trajectory-view.tsx}')
		)
		expect(audit.readOperations).toBe(2)
		expect(audit.reads.map(r => [r.path, r.count])).toEqual([
			['/repo/src/activity-view.tsx', 1],
			['/repo/src/activity-waterfall.tsx', 1],
			['/repo/src/session-detail.tsx', 2],
			['/repo/src/trajectory/trajectory-view.tsx', 1]
		])
	})

	it('多组花括号做有界展开，保留引号、转义、直接参数和 PowerShell 的字面量', async () => {
		const audit = await auditFiles(
			shell('cat src/{a,b}.{js,ts}'),
			shell("cat 'src/{x,y}.ts' src/\\{u,v\\}.ts"),
			shell('cat src/' + '{a,b}'.repeat(12) + '.ts'),
			{ type: 'response_item', payload: { type: 'local_shell_call', call_id: 'local', action: { type: 'exec', command: ['cat', 'src/{argv,only}.ts'] } } },
			shell("Get-Content -LiteralPath 'src/{ps,only}.ts'", 'pwsh')
		)
		expect(audit.reads.map(r => r.path).sort()).toEqual([
			'src/a.js',
			'src/a.ts',
			'src/b.js',
			'src/b.ts',
			'src/{argv,only}.ts',
			'src/{ps,only}.ts',
			'src/{u,v}.ts',
			'src/{x,y}.ts'
		])
	})

	it('只把成功 patch_apply_end 的文件计入修改', async () => {
		const result = await auditFiles(
			patch({ 'C:\\Demo\\a.ts': { type: 'add', unified_diff: '+x' } }),
			patch({ 'C:\\Demo\\rejected.ts': { type: 'update', unified_diff: '+bad' } }, false)
		)
		expect(result.changes).toHaveLength(1)
		expect(result.changes[0]).toMatchObject({ path: 'C:/Demo/a.ts', additions: 1 })
		expect(result.patchAttempts).toBe(2)
		expect(result.failedPatchAttempts).toBe(1)
	})

	it('搜索命令只计搜索操作，不读取搜索输出中的路径', async () => {
		const result = await auditFiles(shell('rg -n TODO src; Get-Content -LiteralPath src/a.ts', 'pwsh'))
		expect(result.searchOperations).toBe(1)
		expect(result.readOperations).toBe(1)
		expect(result.reads.map(file => file.path)).toEqual(['src/a.ts'])
	})

	it('明确读取工具保留状态并按路径合并', async () => {
		const result = await auditFiles(
			...['completed', 'failed'].flatMap(status => [
				call(status, 'read_file', { path: 'src/a.ts' }),
				{ type: 'response_item', payload: { type: 'function_call_output', call_id: status, output: { status } } }
			])
		)
		const file = result.reads[0]
		expect(file).toMatchObject({ path: 'src/a.ts', count: 2 })
		expect(file.occurrences.map(item => item.status)).toEqual(['completed', 'failed'])
	})
})
