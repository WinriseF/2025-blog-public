import { localTools } from '../local-files/policy'
import type { WorkspaceFileSource, DirectoryPage } from './repository-data-source'
import { fileAt, listDirectory, LOCAL_PAGE_SIZE, mapLimited, pathParts, permission, pickSource, supportsPicker, type LocalEntry } from '../local-files/source'
import { decodeText, saveTextSnapshot, type TextSnapshot } from '../local-files/text-file'

const hiddenEntry = (name: string) => name === '.git' || name === '.svn'

export class BrowserDirectory implements WorkspaceFileSource {
	readonly source = 'browser-directory'
	readonly key = `browser-directory:${crypto.randomUUID()}`
	private directories = new Map<string, LocalEntry[]>()

	constructor(private readonly root: LocalEntry) {}

	static async pick(mode: 'read' | 'readwrite' = 'read') {
		if (!supportsPicker('directory')) throw new Error('请使用支持目录访问的 Chrome 或 Edge，通过 HTTPS 打开此页面。')
		return new BrowserDirectory(await pickSource('toolbox-version-control', 'directory', localTools['version-control'].input, mode))
	}

	get name() {
		return this.root.name
	}
	get canEdit() {
		return !!this.root.handle
	}

	async enableWriting() {
		if (!this.root.handle || (await permission(this.root.handle, 'readwrite', true)) !== 'granted') throw new Error('未获得文件写入权限，仍保持只读。')
	}

	refresh() {
		this.directories = new Map()
	}

	async getDirectory(path: string, cursor: string | null, limit = LOCAL_PAGE_SIZE): Promise<DirectoryPage> {
		validateWorkspacePath(path)
		const cache = this.directories
		const entries = cache.get(path) ?? (await listDirectory(this.root, path)).filter(entry => !hiddenEntry(entry.name))
		cache.set(path, entries)

		const start = Number(cursor || 0)
		const end = start + limit
		const items = await mapLimited(entries.slice(start, end), async entry => ({
			name: entry.name,
			path: path ? `${path}/${entry.name}` : entry.name,
			kind: entry.kind,
			size:
				entry.kind === 'file'
					? await entry.getFile().then(
							file => file.size,
							() => null
						)
					: null,
			isBinary: false
		}))
		return { items, nextCursor: end < entries.length ? String(end) : null }
	}

	async openRepositoryFile(path: string) {
		const snapshot = await this.readText(path)
		return { path, content: snapshot.raw, size: new TextEncoder().encode(snapshot.raw).length }
	}

	async openRepositoryImage(path: string) {
		const file = await (await this.file(path)).getFile()
		if (file.size > 16 * 1024 * 1024) throw new Error('图片超过 16 MiB 预览限制')
		return file
	}

	async readText(path: string): Promise<TextSnapshot> {
		return decodeText(await (await this.file(path)).getFile())
	}

	async saveText(path: string, content: string, baseline: TextSnapshot): Promise<TextSnapshot | null> {
		const file = await this.file(path)
		if (!file.handle) throw new Error('当前文件仅支持只读预览')
		return saveTextSnapshot(file.handle, content, baseline)
	}

	private file(path: string) {
		validateWorkspacePath(path)
		return fileAt(this.root, path)
	}
}

export function validateWorkspacePath(path: string) {
	if (pathParts(path).some(name => /[\\:]/.test(name) || hiddenEntry(name))) throw new Error('无效文件路径')
}
