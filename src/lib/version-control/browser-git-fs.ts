import type { PromiseFsClient } from 'isomorphic-git'

function fsError(code: string, message: string) {
	return Object.assign(new Error(message), { code })
}

async function lookup<T>(operation: Promise<T>) {
	try {
		return await operation
	} catch (error) {
		if (error instanceof DOMException && error.name === 'NotFoundError') throw fsError('ENOENT', '路径不存在')
		throw error
	}
}

export function browserGitFs(root: FileSystemDirectoryHandle, allowPack: (size: number) => Promise<boolean>) {
	const directories = new Map<string, Promise<FileSystemDirectoryHandle>>()
	const accepted = new Set<string>()
	const parts = (path: string) => {
		const names = path.split('/').filter(name => name && name !== '.')
		if (names.includes('..')) throw fsError('EACCES', '路径超出所选文件夹')
		return names
	}
	function directory(names: string[]): Promise<FileSystemDirectoryHandle> {
		if (!names.length) return Promise.resolve(root)
		const key = names.join('/')
		let result = directories.get(key)
		if (!result) {
			result = directory(names.slice(0, -1)).then(parent => lookup(parent.getDirectoryHandle(names.at(-1)!)))
			directories.set(key, result)
			result.catch(() => directories.delete(key))
		}
		return result
	}
	async function file(path: string) {
		const names = parts(path)
		if (!names.length) throw fsError('EISDIR', '此路径是目录')
		const parent = await directory(names.slice(0, -1))
		try {
			return await (await lookup(parent.getFileHandle(names.at(-1)!))).getFile()
		} catch (error) {
			if (error instanceof DOMException && error.name === 'TypeMismatchError') throw fsError('EISDIR', '此路径是目录')
			throw error
		}
	}
	async function stat(path: string) {
		let f: File | undefined
		try {
			f = await file(path)
		} catch (error) {
			if ((error as { code?: string }).code !== 'EISDIR') throw error
		}
		const mtimeMs = f?.lastModified ?? 0
		return {
			isFile: () => !!f,
			isDirectory: () => !f,
			isSymbolicLink: () => false,
			size: f?.size ?? 0,
			mode: f ? 0o100644 : 0o040755,
			mtimeMs,
			ctimeMs: mtimeMs,
			mtime: new Date(mtimeMs),
			ctime: new Date(mtimeMs),
			uid: 0,
			gid: 0,
			dev: 0,
			ino: 0
		}
	}
	const readonly = async () => {
		throw fsError('EROFS', 'Git 历史使用只读授权')
	}
	const promises = {
		async readFile(path: string, options?: string | { encoding?: string }) {
			const f = await file(path)
			if (path.endsWith('.pack') && f.size > 256 * 1024 * 1024 && !accepted.has(path)) {
				if (!(await allowPack(f.size))) throw fsError('ECANCELED', '已取消读取大对象包，可通过 Agent 打开仓库')
				accepted.add(path)
			}
			return typeof options === 'string' || options?.encoding ? f.text() : f.arrayBuffer()
		},
		async readdir(path: string) {
			const dir = await directory(parts(path))
			const names: string[] = []
			for await (const name of (dir as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }).keys()) names.push(name)
			return names
		},
		stat,
		lstat: stat,
		readlink: readonly,
		writeFile: readonly,
		mkdir: readonly,
		rmdir: readonly,
		unlink: readonly,
		symlink: readonly
	} satisfies PromiseFsClient['promises']
	return { promises }
}
