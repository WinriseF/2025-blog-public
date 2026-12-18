import { requireInput, type InputMode } from './policy'

export type LocalHandle = FileSystemFileHandle | FileSystemDirectoryHandle
export type PermissionMode = 'read' | 'readwrite'
type Permissions = {
	queryPermission(options: { mode: PermissionMode }): Promise<PermissionState>
	requestPermission(options: { mode: PermissionMode }): Promise<PermissionState>
}
export type LocalFile = { kind: 'file'; name: string; handle?: FileSystemFileHandle; reselect?: 'file'; getFile: () => Promise<File> }
export type LocalDirectory = {
	kind: 'directory'
	name: string
	handle?: FileSystemDirectoryHandle
	selectedFiles?: LocalFile[]
	reselect?: InputMode
	entries: () => AsyncIterable<LocalEntry>
}
export type LocalEntry = LocalFile | LocalDirectory

export function permission(handle: LocalHandle, mode: PermissionMode = 'read', request = false) {
	const target = handle as LocalHandle & Permissions
	return request ? target.requestPermission({ mode }) : target.queryPermission({ mode })
}

export function fromHandle(handle: LocalHandle): LocalEntry {
	if (handle.kind === 'file') return nativeFile(handle)
	return {
		kind: 'directory',
		name: handle.name,
		handle,
		async *entries() {
			for await (const child of (handle as FileSystemDirectoryHandle & { values(): AsyncIterable<LocalHandle> }).values()) yield fromHandle(child)
		}
	}
}

function nativeFile(handle: FileSystemFileHandle, name = handle.name): LocalFile {
	return { kind: 'file', name, handle, getFile: () => handle.getFile() }
}

function fromFile(file: File): LocalFile {
	return { kind: 'file', name: file.name, reselect: 'file', getFile: async () => file }
}

function directory(name: string, children: Map<string, LocalEntry>): LocalDirectory {
	return {
		kind: 'directory',
		name,
		async *entries() {
			yield* children.values()
		}
	}
}

function addUnique(children: Map<string, LocalEntry>, entry: LocalEntry) {
	let name = entry.name
	for (let i = 2; children.has(name); i++) name = `${i}-${entry.name}`
	children.set(name, name === entry.name ? entry : { ...entry, name })
}

function groupEntries(entries: LocalEntry[], input: InputMode): LocalEntry {
	if (!entries.length) throw new Error('没有可读取的文件或目录')
	requireInput(input, entries[0].kind, entries.length)
	if (entries.length === 1) return entries[0]
	const children = new Map<string, LocalEntry>()
	for (const entry of entries) addUnique(children, entry)
	const group = directory(`本地文件 · ${entries.length} 项`, children)
	if (entries.every(entry => entry.kind === 'file')) group.selectedFiles = entries
	if (entries.some(entry => entry.reselect)) {
		group.reselect = entries.every(entry => entry.kind === entries[0].kind) ? entries[0].kind : 'mixed'
	}
	return group
}

// FileList is a snapshot. Build only its paths, without reading file contents.
export async function fromFiles(files: File[], input: InputMode = 'mixed'): Promise<LocalEntry> {
	const roots = new Map<string, LocalEntry>()
	const directories = new Map<string, Map<string, LocalEntry>>()
	for (const [index, file] of files.entries()) {
		if (index && index % 512 === 0) await yieldToPage()
		const names = file.webkitRelativePath?.split('/').filter(Boolean) || []
		names.pop()
		let children = roots
		let path = ''
		for (const name of names) {
			path += '/' + name
			let next = directories.get(path)
			if (!next) {
				next = new Map()
				directories.set(path, next)
				addUnique(children, { ...directory(name, next), reselect: 'directory' })
			}
			children = next
		}
		addUnique(children, fromFile(file))
	}
	return groupEntries([...roots.values()], input)
}

function fromLegacy(entry: FileSystemEntry): LocalEntry {
	if (entry.isFile)
		return {
			kind: 'file',
			name: entry.name,
			getFile: () => new Promise((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))
		}
	return {
		kind: 'directory',
		name: entry.name,
		async *entries() {
			const reader = (entry as FileSystemDirectoryEntry).createReader()
			for (;;) {
				const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
				if (!batch.length) return
				for (const child of batch) yield fromLegacy(child)
			}
		}
	}
}

type DropItem = DataTransferItem & { getAsFileSystemHandle?: () => Promise<LocalHandle | null> }

export async function readDrop(transfer: DataTransfer, input: InputMode = 'mixed', directoryMode: 'handle' | 'entry' = 'handle'): Promise<LocalEntry | null> {
	// All handles, legacy entries and File snapshots must be captured in the drop event's synchronous turn.
	const files = Array.from(transfer.files)
	const items = Array.from(transfer.items).filter(item => item.kind === 'file')
	const captured = (
		await Promise.all(
			items.map(async item => {
				const legacy = item.webkitGetAsEntry?.()
				// A dropped directory entry supports read-only imports without requesting a persistent handle.
				if (directoryMode === 'entry' && legacy?.isDirectory) return fromLegacy(legacy)
				const pending = (item as DropItem).getAsFileSystemHandle?.()
				const file = item.getAsFile()
				const handle = await pending?.catch(() => null)
				return handle ? fromHandle(handle) : legacy ? fromLegacy(legacy) : file
			})
		)
	).filter(entry => entry !== null)
	if (!captured.length) return files.length ? fromFiles(files, input) : null
	if (captured.length !== items.length) throw new Error('部分拖入项无法读取，请重新选择文件或目录。')
	if (captured.every(entry => entry instanceof File)) return fromFiles(captured, input)
	return groupEntries(captured.map(entry => entry instanceof File ? fromFile(entry) : entry), input)
}

type PickerWindow = Window & {
	showOpenFilePicker?: (options: { id: string; multiple: boolean }) => Promise<FileSystemFileHandle[]>
	showDirectoryPicker?: (options: { id: string; mode: PermissionMode; startIn?: FileSystemHandle }) => Promise<FileSystemDirectoryHandle>
}

export function supportsPicker(kind: LocalEntry['kind']) {
	return window.isSecureContext && !!(kind === 'file' ? (window as PickerWindow).showOpenFilePicker : (window as PickerWindow).showDirectoryPicker)
}

export async function pickSource(id: string, kind: LocalEntry['kind'], input: InputMode, mode: PermissionMode = 'read') {
	requireInput(input, kind)
	const picker = window as PickerWindow
	const handles = kind === 'directory'
		? [await picker.showDirectoryPicker!({ id, mode })]
		: await picker.showOpenFilePicker!({ id, multiple: input === 'mixed' })
	return groupEntries(handles.map(fromHandle), input)
}

function rootDirectory(source: LocalEntry) {
	return source.kind === 'directory' ? source : directory(source.name, new Map([[source.name, source]]))
}

export function pathParts(path: string) {
	const names = path ? path.split('/') : []
	if (names.some(name => !name || name === '.' || name === '..')) throw new Error('无效文件路径')
	return names
}

async function childOf(parent: LocalDirectory, name: string, kind: LocalEntry['kind']) {
	if (parent.handle) {
		return kind === 'directory' ? fromHandle(await parent.handle.getDirectoryHandle(name)) : nativeFile(await parent.handle.getFileHandle(name), name)
	}
	for await (const entry of parent.entries()) if (entry.name === name && entry.kind === kind) return entry
	throw new Error(`找不到 ${name}`)
}

export async function directoryAt(source: LocalEntry, path: string): Promise<LocalDirectory> {
	let parent = rootDirectory(source)
	for (const name of pathParts(path)) parent = (await childOf(parent, name, 'directory')) as LocalDirectory
	return parent
}

export async function fileAt(source: LocalEntry, path: string): Promise<LocalFile> {
	const names = pathParts(path)
	const name = names.pop()
	if (!name) throw new Error('文件路径为空')
	return childOf(await directoryAt(source, names.join('/')), name, 'file') as Promise<LocalFile>
}

type MovableFile = FileSystemFileHandle & { move: (name: string) => Promise<void> }

export function canRenameFile(handle?: FileSystemFileHandle): handle is MovableFile {
	return !!handle && 'move' in handle && typeof handle.move === 'function'
}

export async function renameLocalFile(handle: MovableFile, source: LocalEntry, path: string, name: string) {
	if (!name.trim() || name === '.' || name === '..' || /[\\/\0]/.test(name)) throw new Error('请输入有效的文件名')
	const folderPath = path.slice(0, Math.max(0, path.lastIndexOf('/')))
	const parent = source.kind === 'directory' ? (await directoryAt(source, folderPath)).handle :
		await (window as PickerWindow).showDirectoryPicker?.({ id: 'markdown-rename', mode: 'readwrite', startIn: handle })
	if (!parent || (await parent.resolve(handle))?.length !== 1) throw new Error('请选择原文件所在的目录')
	if (await permission(handle, 'readwrite', true) !== 'granted') throw new Error('未获得重命名权限')
	await navigator.locks.request('markdown-editor:save', async () => {
		// Native move can replace an existing file. Check the destination before calling it.
		try {
			await parent.getFileHandle(name)
			throw new Error('目录中已有同名文件')
		} catch (error) {
			if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error
		}
		try {
			await handle.move(name)
		} catch (error) {
			if (error instanceof DOMException && error.name === 'NotSupportedError') throw new Error('当前浏览器不支持重命名此本地文件')
			throw error
		}
	})
	return nativeFile(handle, name)
}

export const yieldToPage = () => new Promise<void>(resolve => setTimeout(resolve, 0))

export const LOCAL_PAGE_SIZE = 96

export async function listDirectory(source: LocalEntry, path: string, signal?: AbortSignal) {
	const entries: LocalEntry[] = []
	for await (const entry of (await directoryAt(source, path)).entries()) {
		signal?.throwIfAborted()
		entries.push(entry)
		if (entries.length % 256 === 0) await yieldToPage()
	}
	return entries.sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory') || a.name.localeCompare(b.name))
}

export async function* walkFiles(source: LocalEntry, signal?: AbortSignal, prefix = ''): AsyncGenerator<{ path: string; file: LocalFile }> {
	let count = 0
	for await (const entry of rootDirectory(source).entries()) {
		if (++count % 256 === 0) await yieldToPage()
		signal?.throwIfAborted()
		const path = prefix + entry.name
		if (entry.kind === 'directory') yield* walkFiles(entry, signal, path + '/')
		else yield { path, file: entry }
	}
}

export async function mapLimited<T, R>(items: readonly T[], work: (item: T) => Promise<R>, width = 8): Promise<R[]> {
	const result: R[] = []
	let next = 0
	await Promise.all(
		Array.from({ length: Math.min(items.length, width) }, async () => {
			while (next < items.length) {
				const index = next++
				result[index] = await work(items[index])
			}
		})
	)
	return result
}
