import { basename, normalize } from 'pathe'
import type { FileAudit, FileChange, FileChangeOperation, FileRead } from '@/lib/codex-session/types'

export type FileEntry = { key: string; path: string; change?: FileChange; read?: FileRead }
export type FileMode = 'all' | 'changes' | 'reads'
export type OperationFilter = 'all' | FileChangeOperation

type Folder = {
	key: string
	name: string
	folders: Map<string, Folder>
	files: FileEntry[]
	count: number
	reads: number
	additions: number
	deletions: number
}

export type FileRow = { key: string; name: string; depth: number } & ({ kind: 'folder'; folder: Folder } | { kind: 'file'; file: FileEntry })

const { compare } = new Intl.Collator('zh-CN', { numeric: true })
const drivePath = /^[a-z]:\//i

function searchPath(path: string) {
	return path.replaceAll('\\', '/').toLowerCase()
}

export function mergeFiles(audit: FileAudit) {
	const files = new Map<string, FileEntry>()
	for (const change of audit.changes) files.set(change.key, { key: change.key, path: change.path, change })
	for (const read of audit.reads) {
		const existing = files.get(read.key)
		if (existing) existing.read = read
		else files.set(read.key, { key: read.key, path: read.path, read })
	}
	return [...files.values()].sort((a, b) => compare(a.path, b.path))
}

export function filterFiles(files: FileEntry[], mode: FileMode, query: string, operation: OperationFilter) {
	const search = searchPath(query.trim())
	if (!search && mode === 'all') return files
	return files.filter(({ path, change, read }) => {
		if (mode === 'reads' && !read) return false
		if (mode === 'changes' && (!change || (operation !== 'all' && !change.operations.includes(operation)))) return false
		if (!search || path.toLowerCase().includes(search)) return true
		return change?.originalPaths.some(p => searchPath(p).includes(search))
	})
}

function folder(key: string, name: string): Folder {
	return { key, name, folders: new Map(), files: [], count: 0, reads: 0, additions: 0, deletions: 0 }
}

function include(dir: Folder, file: FileEntry) {
	dir.count++
	dir.reads += file.read?.count ?? 0
	dir.additions += file.change?.additions ?? 0
	dir.deletions += file.change?.deletions ?? 0
}

// Work only with normalized evidence paths. A session can originate on a different OS.
export function fileTree(files: FileEntry[], cwd?: string) {
	const base = cwd && normalize(cwd.replaceAll('\\', '/'))
	const directory = base && base.replace(/\/$/, '') + '/'
	const prefix = directory && drivePath.test(directory) ? directory.toLowerCase() : directory
	const project = folder('project', base ? basename(base) || base : '会话文件')
	const outside = folder('external', '项目外文件')
	const keys = new Set<string>()
	for (const file of files) {
		const path = file.path
		// The collector already folds Windows drive paths to lowercase in file.key.
		const insensitive = drivePath.test(path)
		const local = prefix && file.key.startsWith(prefix)
		const external = !local && (path.startsWith('../') || (base && (insensitive || path.startsWith('/'))))
		let dir = external ? outside : project
		const parts = (local ? path.slice(prefix.length) : path).split('/')
		include(dir, file)
		keys.add(dir.key)
		for (const part of parts.slice(0, -1)) {
			if (!part) continue
			const key = insensitive ? part.toLowerCase() : part
			let child = dir.folders.get(key)
			if (!child) {
				child = folder(dir.key + '/' + key, part)
				dir.folders.set(key, child)
				keys.add(child.key)
			}
			dir = child
			include(dir, file)
		}
		dir.files.push(file)
	}
	return { roots: [project, outside].filter(dir => dir.count), keys }
}

function fileRow(file: FileEntry, depth: number): FileRow {
	return { kind: 'file', key: 'file:' + file.key, name: basename(file.path), depth, file }
}

export function flatFileRows(files: FileEntry[]) {
	return files.map(file => fileRow(file, 0))
}

export function fileRows(roots: Folder[], closed: ReadonlySet<string>): FileRow[] {
	const rows: FileRow[] = []
	function visit(dir: Folder, depth: number) {
		let name = dir.name
		// Keep the project and external roots visible even when there is only one branch.
		while (depth && !dir.files.length && dir.folders.size === 1) {
			dir = dir.folders.values().next().value!
			name += '/' + dir.name
		}
		rows.push({ kind: 'folder', key: dir.key, name, depth, folder: dir })
		if (closed.has(dir.key)) return
		for (const child of [...dir.folders.values()].sort((a, b) => compare(a.name, b.name))) visit(child, depth + 1)
		for (const file of dir.files) rows.push(fileRow(file, depth + 1))
	}
	for (const root of roots) visit(root, 0)
	return rows
}
