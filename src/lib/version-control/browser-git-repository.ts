import { proxy, wrap } from 'comlink'
import { PREVIEW_SIDE_LIMIT } from './types'
import { validateWorkspacePath, type BrowserDirectory } from './browser-directory'
import type { BrowserGitWorker } from './browser-git.worker'
import type { RepositoryDataSource } from './repository-data-source'

export class BrowserGitRepository implements RepositoryDataSource {
	readonly source = 'browser-directory'
	readonly key: string
	private worker = new Worker(new URL('./browser-git.worker.ts', import.meta.url), { type: 'module' })
	private api = wrap<BrowserGitWorker>(this.worker)
	private stopped = new AbortController()
	constructor(
		private directory: BrowserDirectory,
		private handle: FileSystemDirectoryHandle,
		private metadataRoot: boolean
	) {
		this.key = directory.key
		this.worker.onerror = event => this.stop(new Error(event.message || '本地 Git 读取失败'))
	}
	private stop(reason: Error) {
		this.stopped.abort(reason)
		this.worker.terminate()
	}
	private async request<T>(promise: Promise<T>) {
		const signal = this.stopped.signal
		signal.throwIfAborted()
		let abort: () => void
		const cancelled = new Promise<never>((_, reject) => {
			abort = () => reject(signal.reason)
			signal.addEventListener('abort', abort, { once: true })
		})
		try {
			return await Promise.race([promise, cancelled])
		} finally {
			signal.removeEventListener('abort', abort!)
		}
	}
	connectHistory() {
		return this.request(
			this.api.open(
				this.handle,
				this.metadataRoot,
				proxy(
					async (size: number) =>
						!this.stopped.signal.aborted && window.confirm('读取 ' + Math.ceil(size / 1048576) + ' MiB 的 Git 对象包可能占用较多内存。继续在浏览器中读取？')
				)
			)
		)
	}
	dispose() {
		this.stop(new DOMException('仓库已关闭', 'AbortError'))
	}
	async close() {
		this.dispose()
	}
	refresh() {
		return this.request(this.api.refresh())
	}
	getWorkingTreeStatus() {
		return this.request(this.api.getWorkingTreeStatus())
	}
	getBranches() {
		return this.request(this.api.getBranches())
	}
	getHistory(...args: Parameters<RepositoryDataSource['getHistory']>) {
		return this.request(this.api.getHistory(...args))
	}
	openDiff(...args: Parameters<RepositoryDataSource['openDiff']>) {
		return this.request(this.api.openDiff(...args))
	}
	getDiffFiles(...args: Parameters<RepositoryDataSource['getDiffFiles']>) {
		return this.request(this.api.getDiffFiles(...args))
	}
	openPreview(...args: Parameters<RepositoryDataSource['openPreview']>) {
		return this.request(this.api.openPreview(...args))
	}
	getDirectory(...args: Parameters<BrowserDirectory['getDirectory']>) {
		validateWorkspacePath(args[0])
		return this.metadataRoot ? this.request(this.api.headDirectory(...args)) : this.directory.getDirectory(...args)
	}
	openRepositoryFile(path: string) {
		validateWorkspacePath(path)
		if (!this.metadataRoot) return this.directory.openRepositoryFile(path)
		return this.request(this.api.headBlob(path, PREVIEW_SIDE_LIMIT)).then(bytes => {
			if (bytes.includes(0)) throw new Error('二进制文件不支持文本预览')
			return { path, size: bytes.length, content: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
		})
	}
	openRepositoryImage(path: string) {
		validateWorkspacePath(path)
		return this.metadataRoot
			? this.request(this.api.headBlob(path, 16 * 1024 * 1024)).then(bytes => new Blob([new Uint8Array(bytes)]))
			: this.directory.openRepositoryImage(path)
	}
}
