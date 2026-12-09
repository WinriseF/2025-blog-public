import { Buffer } from 'buffer'
import { expose } from 'comlink'
import * as git from 'isomorphic-git'
import { BrowserGitDiff } from './browser-git-diff'
import { browserGitFs } from './browser-git-fs'
import { BrowserGitHistory, type GitContext } from './browser-git-history'
import type { RepositoryDataSource } from './repository-data-source'
import type { RepositoryOverview, RepositoryTreeEntry } from './types'

Object.assign(globalThis, { Buffer })
class GitWorker {
	private ctx!: GitContext
	private root!: FileSystemDirectoryHandle
	private history!: BrowserGitHistory
	private diffs!: BrowserGitDiff
	private head?: string

	async open(root: FileSystemDirectoryHandle, metadataRoot: boolean, allowPack: (size: number) => Promise<boolean>) {
		this.root = root
		this.ctx = { fs: browserGitFs(root, allowPack), dir: '/', gitdir: metadataRoot ? '/' : '/.git', cache: {} }
		const objectFormat = await git.getConfig({ ...this.ctx, path: 'extensions.objectformat' })
		const refStorage = await git.getConfig({ ...this.ctx, path: 'extensions.refstorage' })
		if ((objectFormat && objectFormat !== 'sha1') || (refStorage && refStorage !== 'files'))
			throw new Error('当前浏览器读取器仅支持 SHA-1 对象和文件形式的 Git 引用')

		return this.refresh()
	}
	async refresh(): Promise<RepositoryOverview> {
		this.ctx.cache = {}
		this.history = new BrowserGitHistory(this.ctx)
		this.diffs = new BrowserGitDiff(this.ctx, this.root)
		const { head, current, stashCount, tracking } = await this.history.load()
		this.head = head ?? undefined
		const isBare = this.ctx.gitdir === '/'

		return {
			repositoryKind: 'git',
			displayName: this.root.name,
			currentBranch: current,
			isDetachedHead: !!head && !current,
			isBare,
			headHash: head,
			headShortHash: head?.slice(0, 7) ?? null,
			...tracking,
			stashCount,
			statusPending: !isBare,
			conflictedCount: 0,
			hasStagedChanges: false,
			hasUnstagedChanges: false,
			hasUntrackedFiles: false,
			capabilities: {
				canExport: true,
				supportsHistory: true,
				supportsBranchFilter: true,
				supportsStaging: !isBare,
				hasWorkingTree: !isBare,
				supportsImagePreview: true
			}
		}
	}
	async getWorkingTreeStatus() {
		const { groups, conflicts } = await this.diffs.workspace(this.head)
		const values = [...groups.values()]
		return {
			statusPending: false,
			conflictedCount: conflicts.size,
			hasStagedChanges: values.some(g => g.includes('staged')),
			hasUnstagedChanges: values.some(g => g.includes('unstaged')),
			hasUntrackedFiles: values.some(g => g.includes('untracked'))
		}
	}
	async headDirectory(path: string, cursor: string | null, limit = 96) {
		if (!this.head) return { items: [], nextCursor: null }
		const { tree } = await git.readTree({ ...this.ctx, oid: this.head, filepath: path || undefined })
		const entries: RepositoryTreeEntry[] = tree.map(entry => ({
			name: entry.path,
			path: path ? path + '/' + entry.path : entry.path,
			kind: entry.type === 'tree' ? 'directory' : entry.type === 'commit' ? 'submodule' : entry.mode === '120000' ? 'symlink' : 'file',
			size: null,
			isBinary: false
		}))
		entries.sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory') || a.name.localeCompare(b.name))
		const start = Number(cursor ?? 0),
			end = start + limit
		return { items: entries.slice(start, end), nextCursor: end < entries.length ? String(end) : null }
	}
	async headBlob(path: string, limit: number) {
		if (!this.head) throw new Error('仓库尚无提交')
		const { blob } = await git.readBlob({ ...this.ctx, oid: this.head, filepath: path })
		if (blob.length > limit) throw new Error('文件超过预览大小限制')
		return blob
	}

	getBranches() {
		return this.history.branches
	}
	getHistory(...args: Parameters<BrowserGitHistory['page']>) {
		return this.history.page(...args)
	}
	openDiff(...args: Parameters<RepositoryDataSource['openDiff']>) {
		return this.diffs.open(...args, this.head)
	}
	getDiffFiles(...args: Parameters<BrowserGitDiff['files']>) {
		return this.diffs.files(...args)
	}
	openPreview(...args: Parameters<BrowserGitDiff['preview']>) {
		return this.diffs.preview(...args)
	}
}

export type BrowserGitWorker = GitWorker
expose(new GitWorker())
