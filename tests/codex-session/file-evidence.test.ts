import { describe, expect, it } from 'vitest'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { analyzeShellProcesses } from '../../src/lib/codex-session/shell-analysis'
import { FileEvidenceCollector } from '../../src/lib/codex-session/file-evidence'
import type { ParsedCommand, ProcessRun } from '../../src/lib/codex-session/types'

const context = { sequence: 1, callId: 'patch', sourceRefs: [{ line: 1, byteStart: 0, byteEnd: 10 }] }

function processWithCommands(commands: ParsedCommand[]): ProcessRun {
	return {
		id: 'process-1',
		sequence: 1,
		command: 'rg ...; Get-Content src/a.ts',
		status: 'completed',
		continuationCallIds: [],
		sourceRefs: [],
		analysis: { dialect: 'powershell', status: 'complete', commands, errorCount: 0, notes: [] }
	}
}

function command(id: string, normalizedName: string, raw: string): ParsedCommand {
	return {
		id,
		name: normalizedName,
		normalizedName,
		category: normalizedName === 'rg' ? 'search' : 'file',
		summary: normalizedName,
		raw,
		start: 0,
		end: raw.length,
		depth: 0,
		confidence: 'confirmed',
		inLoop: false,
		conditional: false,
		inPipeline: false
	}
}

describe('file evidence', () => {
	it('把一条 Shell 读取命令中的花括号列表拆为独立文件，操作次数不变', async () => {
		const item = processWithCommands([])
		item.cwd = '/repo'
		item.command = 'cat src/{activity-waterfall,activity-view,session-detail}.tsx; sed -n "1,20p" src/{session-detail.tsx,trajectory/trajectory-view.tsx}'
		await analyzeShellProcesses([item], pathToFileURL(resolve('public/wasm/codex-session') + sep).href)
		const collector = new FileEvidenceCollector()
		collector.addProcesses([item])
		const audit = collector.result()
		expect(audit.readOperations).toBe(2)
		expect(audit.reads.map(r => [r.path, r.count])).toEqual([
			['/repo/src/activity-view.tsx', 1],
			['/repo/src/activity-waterfall.tsx', 1],
			['/repo/src/session-detail.tsx', 2],
			['/repo/src/trajectory/trajectory-view.tsx', 1]
		])
	})

	it('多组花括号做有界展开，保留引号、转义、直接参数和 PowerShell 的字面量', () => {
		const collector = new FileEvidenceCollector()
		const shell = processWithCommands([
			command('groups', 'cat', 'cat src/{a,b}.{js,ts}'),
			command('literal', 'cat', "cat 'src/{x,y}.ts' src/\\{u,v\\}.ts"),
			command('limit', 'cat', 'cat src/' + '{a,b}'.repeat(12) + '.ts')
		])
		shell.analysis!.dialect = 'bash'
		const direct = processWithCommands([command('direct', 'cat', 'cat src/{argv,only}.ts')])
		direct.executionMode = 'argv'
		direct.analysis!.dialect = 'generic'
		const powershell = processWithCommands([command('ps', 'get-content', 'Get-Content -LiteralPath src/{ps,only}.ts')])
		collector.addProcesses([shell, direct, powershell])
		expect(
			collector
				.result()
				.reads.map(r => r.path)
				.sort()
		).toEqual(['src/a.js', 'src/a.ts', 'src/b.js', 'src/b.ts', 'src/{argv,only}.ts', 'src/{ps,only}.ts', 'src/{u,v}.ts', 'src/{x,y}.ts'])
	})

	it('只把成功 patch_apply_end 的文件计入修改', () => {
		const collector = new FileEvidenceCollector()
		collector.addPatchApplyEnd({ 'C:\\Demo\\a.ts': { type: 'add', unified_diff: '+x' } }, true, context)
		collector.addPatchApplyEnd({ 'C:\\Demo\\rejected.ts': { type: 'update', unified_diff: '+bad' } }, false, { ...context, sequence: 2 })
		const result = collector.result()

		expect(result.changes).toHaveLength(1)
		expect(result.changes[0]).toMatchObject({ path: 'C:/Demo/a.ts', additions: 1 })
		expect(result.patchAttempts).toBe(2)
		expect(result.failedPatchAttempts).toBe(1)
	})

	it('搜索命令只计搜索操作，不读取搜索输出中的路径', () => {
		const collector = new FileEvidenceCollector()
		collector.addProcesses([
			processWithCommands([command('search', 'rg', 'rg -n TODO src'), command('read', 'get-content', 'Get-Content -LiteralPath src/a.ts')])
		])
		const result = collector.result()

		expect(result.searchOperations).toBe(1)
		expect(result.readOperations).toBe(1)
		expect(result.reads.map(file => file.path)).toEqual(['src/a.ts'])
	})

	it('明确读取工具保留状态并按路径合并', () => {
		const collector = new FileEvidenceCollector()
		collector.addToolCall('read_file', { path: 'src/a.ts' }, context)
		collector.addToolCall('read_file', { path: 'src/a.ts' }, { ...context, sequence: 2, callId: 'read-2' })
		collector.applyCallStatus('patch', 'completed')
		collector.applyCallStatus('read-2', 'failed')
		const file = collector.result().reads[0]

		expect(file).toMatchObject({ path: 'src/a.ts', count: 2 })
		expect(file.occurrences.map(item => item.status)).toEqual(['completed', 'failed'])
	})
})
