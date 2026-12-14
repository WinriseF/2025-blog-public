import { expect, it } from 'vitest'
import { fileRows, fileTree, filterFiles, flatFileRows, mergeFiles } from '../../src/app/toolbox/codex-session/file-tree'
import { FileEvidenceCollector } from '../../src/lib/codex-session/file-evidence'

const context = { sequence: 1, cwd: '/work/demo', sourceRefs: [] }

function sample() {
	const collector = new FileEvidenceCollector()
	collector.addToolCall('read_file', { path: 'src/app/view.ts' }, context)
	collector.addToolCall('read_file', { path: 'src/app/view.ts' }, { ...context, sequence: 2 })
	collector.addToolCall('read_file', { path: '/work/demo-other/view.ts' }, context)
	collector.addPatchApplyEnd(
		{
			'src/app/view.ts': { type: 'update', unified_diff: '-a\n+b\n+c' },
			'src/old.ts': { type: 'update', move_path: 'src/app/new.ts' },
			'README.md': { type: 'add', unified_diff: '+file' }
		},
		true,
		context
	)
	return mergeFiles(collector.result())
}

it('按完整路径合并读写，紧凑目录只统计本目录和后代，项目同前缀不混入', () => {
	const files = sample()
	expect(files).toHaveLength(4)
	const { roots, keys } = fileTree(files, context.cwd + '/')
	expect(roots.map(dir => dir.name)).toEqual(['demo', '项目外文件'])
	expect(roots[0]).toMatchObject({ count: 3, reads: 2, additions: 3, deletions: 1 })
	expect(roots[1]).toMatchObject({ count: 1, reads: 1, additions: 0 })
	const rows = fileRows(roots, new Set())
	expect(rows.map(r => r.name)).toEqual(['demo', 'src/app', 'new.ts', 'view.ts', 'README.md', '项目外文件', 'work/demo-other', 'view.ts'])
	expect(rows[1]).toMatchObject({ folder: { count: 2, reads: 2, additions: 2, deletions: 1 } })
	expect(rows[3]).toMatchObject({ file: { change: { operations: ['modify'] }, read: { count: 2 } } })
	expect(fileRows(roots, keys).length).toBe(2)
	expect(fileRows(roots, new Set([rows[1].key])).map(r => r.name)).toContain('README.md')
})

it('按变更类型和原始文件路径查找，读取和全部不继承变更筛选', () => {
	const files = sample()
	expect(filterFiles(files, 'changes', 'src/old.ts', 'move').map(f => f.path)).toEqual(['/work/demo/src/app/new.ts'])
	expect(filterFiles(files, 'changes', 'old.ts', 'modify')).toHaveLength(0)
	expect(filterFiles(files, 'reads', 'view', 'move')).toHaveLength(2)
	expect(filterFiles(files, 'all', 'SRC\\app', 'create')).toHaveLength(2)
})

it('文件树与平级列表共用文件标识，同名文件的详情仍然独立', () => {
	const files = filterFiles(sample(), 'all', 'view.ts', 'all')
	const tree = fileTree(files, context.cwd)
	const leaves = fileRows(tree.roots, new Set()).filter(row => row.kind === 'file')
	const flat = flatFileRows(files)
	expect(flat.map(row => row.name)).toEqual(['view.ts', 'view.ts'])
	expect(new Set(flat.map(row => row.key)).size).toBe(2)
	expect(flat.map(row => row.key).sort()).toEqual(leaves.map(row => row.key).sort())
	expect(flat.every(row => row.depth === 0)).toBe(true)
})

it('Windows 驱动器和目录不区分大小写，同名的不同文件按路径区分', () => {
	const collector = new FileEvidenceCollector()
	for (const path of ['C:/Demo/Src/one.ts', 'c:/demo/src/two.ts', 'D:/Demo/Src/one.ts']) collector.addToolCall('read_file', { path }, context)
	collector.addPatchApplyEnd({ 'c:/demo/src/ONE.ts': { type: 'update' } }, true, context)
	const files = mergeFiles(collector.result())
	const { roots } = fileTree(files, 'C:\\Demo')
	expect(files).toHaveLength(3)
	expect(roots.map(r => r.count)).toEqual([2, 1])
	expect(roots[0].folders.size).toBe(1)
	expect(roots[0].reads).toBe(2)
	expect(fileTree([], undefined).roots).toEqual([])
})
