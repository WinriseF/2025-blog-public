import { describe, expect, it, vi } from 'vitest'
import { directoryAt, fileAt, fromFiles, fromHandle, mapLimited, pickSource, readDrop, walkFiles, type LocalEntry } from '../../src/lib/local-files/source'
import { localTools, type LocalTool } from '../../src/lib/local-files/policy'
import { BrowserDirectory } from '../../src/lib/version-control/browser-directory'

async function paths(source: LocalEntry) {
	const result: string[] = []
	for await (const entry of walkFiles(source)) result.push(entry.path)
	return result
}

function relativeFile(path: string) {
	const file = new File(['content'], path.split('/').at(-1)!)
	Object.defineProperty(file, 'webkitRelativePath', { value: path })
	return file
}

describe('local file sources', () => {
	it('preserves nested fallback paths and duplicate file names', async () => {
		const source = await fromFiles([relativeFile('project/a/readme.md'), relativeFile('project/b/readme.md'), relativeFile('project/a/other.txt')])
		expect(source.name).toBe('project')
		expect(await paths(source)).toEqual(['a/readme.md', 'a/other.txt', 'b/readme.md'])
		expect(await (await (await fileAt(source, 'b/readme.md')).getFile()).text()).toBe('content')
		const flat = await fromFiles([new File(['1'], 'same.md'), new File(['2'], 'same.md')])
		expect(await paths(flat)).toEqual(['same.md', '2-same.md'])
		expect(flat.reselect).toBe('file')
		expect((await fromFiles([relativeFile('repo/a.md'), new File([], 'loose.md')])).reselect).toBe('mixed')
	})

	it.each([
		['database', [true, false, false, false, false]],
		['version-control', [false, true, false, false, false]],
		['markdown', [true, true, true, true, true]],
		['codex-session', [true, true, true, true, true]]
	] satisfies [LocalTool, boolean[]][])('validates top-level fallback selections for %s', async (tool, accepted) => {
		const file = new File([], 'loose.txt')
		const folder = [relativeFile('repo/a.txt'), relativeFile('repo/b.txt')]
		const selections = [[file], folder, [file, file], [file, ...folder], [...folder, relativeFile('other/c.txt')]]
		for (const [i, files] of selections.entries()) {
			const result = fromFiles(files, localTools[tool].input)
			if (accepted[i]) await expect(result).resolves.toBeDefined()
			else await expect(result).rejects.toThrow()
		}
	})

	it('rejects unsupported native pickers before accessing the window', async () => {
		await expect(pickSource('toolbox-version-control', 'file', localTools['version-control'].input)).rejects.toThrow('一个文件夹')
		await expect(pickSource('toolbox-database', 'directory', localTools.database.input)).rejects.toThrow('不支持目录')
	})

	it('preserves the real folder root when a drop only supplies File snapshots', async () => {
		const files = [relativeFile('repo/nested/a.txt'), relativeFile('repo/b.txt')]
		const items = files.map(file => ({ kind: 'file', getAsFile: () => file }))
		const transfer = { items, files } as unknown as DataTransfer
		const source = await readDrop(transfer, localTools['version-control'].input)
		expect(source?.name).toBe('repo')
		expect(await paths(source!)).toEqual(['nested/a.txt', 'b.txt'])
		await expect(readDrop(transfer, localTools.database.input)).rejects.toThrow('不支持目录')
	})

	it('captures every native dropped handle before awaiting and keeps mixed roots', async () => {
		let captures = 0
		const handles = [
			{
				kind: 'directory',
				name: 'project',
				async *values() {
					yield { kind: 'file', name: 'a.md', getFile: async () => new File(['a'], 'a.md') }
				}
			},
			{ kind: 'file', name: 'b.md', getFile: async () => new File(['b'], 'b.md') }
		]
		const transfer = {
			files: [],
			items: handles.map(handle => ({
				kind: 'file',
				getAsFileSystemHandle: async () => {
					captures++
					return handle
				},
				webkitGetAsEntry: () => null,
				getAsFile: () => null
			}))
		} as unknown as DataTransfer
		const pending = readDrop(transfer)
		expect(captures).toBe(2)
		const source = (await pending)!
		expect(source.handle).toBeUndefined()
		expect(source.reselect).toBeUndefined()
		expect(await paths(source)).toEqual(['project/a.md', 'b.md'])
		await expect(readDrop(transfer, 'directory')).rejects.toThrow('一个文件夹')
	})

	it('does not remember an incomplete mixed drop as a single directory', async () => {
		const root = { kind: 'directory', name: 'project' }
		const transfer = {
			files: [],
			items: [root, null].map(handle => ({
				kind: 'file',
				getAsFileSystemHandle: async () => handle,
				webkitGetAsEntry: () => null,
				getAsFile: () => null
			}))
		} as unknown as DataTransfer
		await expect(readDrop(transfer)).rejects.toThrow('部分拖入项无法读取')
	})

	it('uses dropped directory entries without requesting handles when importing read-only', async () => {
		const handle = { kind: 'directory', name: 'sessions' }
		const getAsFileSystemHandle = vi.fn(async () => handle)
		const item = { kind: 'file', getAsFileSystemHandle, webkitGetAsEntry: () => ({ isDirectory: true, name: 'sessions' }), getAsFile: () => null }
		const transfer = { files: [], items: [item] } as unknown as DataTransfer
		expect(await readDrop(transfer, 'mixed', 'entry')).toMatchObject({ kind: 'directory', name: 'sessions' })
		expect(getAsFileSystemHandle).not.toHaveBeenCalled()
		expect((await readDrop(transfer))?.handle).toBe(handle)
	})

	it('reads all legacy directory batches, including entries after the first 100', async () => {
		const entries = Array.from({ length: 231 }, (_, index) => ({
			isFile: true,
			name: `${index}.md`,
			file: (resolve: (file: File) => void) => resolve(new File(['x'], `${index}.md`))
		}))
		const batches = [entries.slice(0, 100), entries.slice(100, 200), entries.slice(200), []]
		const readEntries = vi.fn((resolve: (entries: unknown[]) => void) => resolve(batches.shift()!))
		const transfer = {
			files: [],
			items: [{ kind: 'file', webkitGetAsEntry: () => ({ isDirectory: true, name: 'folder', createReader: () => ({ readEntries }) }), getAsFile: () => null }]
		} as unknown as DataTransfer
		expect(await paths((await readDrop(transfer))!)).toHaveLength(231)
		expect(readEntries).toHaveBeenCalledTimes(4)
	})

	it('lists only the current folder and reads fresh native file snapshots', async () => {
		let content = 'old'
		const getFile = vi.fn(async () => new File([content], 'a.md'))
		const file = { kind: 'file', name: 'a.md', getFile }
		const nested = {
			kind: 'directory',
			name: 'nested',
			values: vi.fn(async function* () {
				yield file
			}),
			getFileHandle: async () => file
		}
		const handle = {
			kind: 'directory',
			name: 'root',
			async *values() {
				yield nested
			},
			getDirectoryHandle: async () => nested
		}
		const source = fromHandle(handle as unknown as FileSystemDirectoryHandle)
		for await (const entry of (await directoryAt(source, '')).entries()) expect(entry.name).toBe('nested')
		expect(nested.values).not.toHaveBeenCalled()
		expect(getFile).not.toHaveBeenCalled()
		const ref = await fileAt(source, 'nested/a.md')
		expect(await (await ref.getFile()).text()).toBe('old')
		content = 'new'
		expect(await (await ref.getFile()).text()).toBe('new')
	})

	it('keeps metadata concurrency bounded and cancels recursive scans', async () => {
		let running = 0
		let peak = 0
		await mapLimited(
			Array.from({ length: 101 }, (_, i) => i),
			async () => {
				peak = Math.max(peak, ++running)
				await Promise.resolve()
				running--
			}
		)
		expect(peak).toBe(8)
		const source = await fromFiles(Array.from({ length: 20 }, (_, i) => relativeFile(`root/${i}.md`)))
		const controller = new AbortController()
		const iterator = walkFiles(source, controller.signal)
		await iterator.next()
		controller.abort()
		await expect(iterator.next()).rejects.toThrow()
	})

	it('keeps version control directory metadata reads paginated', async () => {
		const getFile = vi.fn(async () => new File(['a'], 'a.md'))
		const handle = {
			kind: 'directory',
			name: 'root',
			async *values() {
				for (let i = 0; i < 500; i++) yield { kind: 'file', name: `${i}.md`, getFile }
			}
		}
		const directory = new BrowserDirectory(fromHandle(handle as unknown as FileSystemDirectoryHandle))
		const page = await directory.getDirectory('', null)
		expect(page.items).toHaveLength(96)
		expect(page.nextCursor).toBe('96')
		expect(getFile).toHaveBeenCalledTimes(96)
		await directory.getDirectory('', '96')
		expect(getFile).toHaveBeenCalledTimes(192)
	})
})
