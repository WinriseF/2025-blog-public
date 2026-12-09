'use client'

import type { PatchEntry } from './pasted-patch'
import { rememberGitHub } from './recent-github'
import { isSelectableFile, summarizeDiffFiles } from './diff-summary'
import { create } from 'zustand'
import { BrowserDirectory } from './browser-directory'
import type { LocalDirectory } from '../local-files/source'
import { VersionControlBridge } from './bridge'
import { GitHubRestRepositoryDataSource } from './github-rest-repository-data-source'
import { LocalAgentRepositoryDataSource, type RepositoryDataSource } from './repository-data-source'
import type {
	ConflictPerspective,
	DiffFile,
	DiffSessionInfo,
	GraphCommit,
	RepositoryBranch,
	RepositoryCandidate,
	RepositoryOverview,
	RevisionRef,
	VersionControlCallback,
	WorkingTreeGroup
} from './types'

export type VersionSelection = { kind: 'working-tree'; label: string } | { kind: 'commit'; commit: GraphCommit }

type VersionControlState = {
	workspaceKey: string | null
	browserDirectory: BrowserDirectory | null
	fileRevision: number
	pastedPatch: PatchEntry[] | null
	importPatch: (entries: PatchEntry[]) => void
	openLocalSource: (source: LocalDirectory) => Promise<void>
	authorizeLocalEditing: () => Promise<boolean>
	disconnectAgent: () => void
	agentBridge: VersionControlBridge | null
	repository: RepositoryDataSource | null
	connection: 'idle' | 'launching' | 'connecting' | 'connected' | 'error'
	expectedNonce: string | null
	error: string | null
	candidates: RepositoryCandidate[]
	overview: RepositoryOverview | null
	branches: RepositoryBranch[]
	branchesLoaded: boolean
	branchesLoading: boolean
	branchFilter: string[]
	commits: GraphCommit[]
	historyCursor: string | null
	historyHasMore: boolean
	search: string
	selection: VersionSelection | null
	comparison: { old: VersionSelection; current: VersionSelection } | null
	group: WorkingTreeGroup
	diff: DiffSessionInfo | null
	files: DiffFile[]
	selectedFileIds: Set<number>
	activeFile: DiffFile | null
	conflictPerspective: ConflictPerspective
	loading: boolean
	setLaunch: (nonce: string) => void
	connect: (callback: VersionControlCallback) => Promise<void>
	openRemoteRepository: (url: string) => Promise<void>
	selectRepository: () => Promise<void>
	chooseRepositoryCandidate: (candidateId: string) => Promise<void>
	connectHistory: () => Promise<void>
	closeRepository: () => Promise<void>
	loadBranches: () => Promise<void>
	loadMoreHistory: () => Promise<void>
	setBranchFilter: (branchRefs: string[]) => void
	setSearch: (query: string) => Promise<void>
	selectVersion: (selection: VersionSelection) => Promise<void>
	compareWith: (selection: VersionSelection) => Promise<void>
	clearComparison: () => Promise<void>
	setGroup: (group: WorkingTreeGroup) => Promise<void>
	refresh: () => Promise<void>
	toggleFile: (fileId: number) => void
	toggleFiles: (fileIds: number[], selected: boolean) => void
	invertFiles: (fileIds: number[]) => void
	openFile: (file: DiffFile | null) => void
	setPerspective: (perspective: ConflictPerspective) => void
	clearError: () => void
	clearCandidates: () => void
	disconnect: () => void
}

const initialSession = {
	pastedPatch: null,
	repository: null,
	candidates: [],
	overview: null,
	branches: [],
	branchesLoaded: false,
	branchesLoading: false,
	branchFilter: [],
	commits: [],
	historyCursor: null,
	historyHasMore: false,
	selection: null,
	comparison: null,
	diff: null,
	files: [],
	selectedFileIds: new Set<number>(),
	activeFile: null,
}

const DIFF_INTENT_DEBOUNCE_MS = 90
const BRANCH_FILTER_DEBOUNCE_MS = 220
let latestDiffGeneration = 0
let diffQueue: Promise<void> = Promise.resolve()
let latestHistoryGeneration = 0
let branchFilterTimer: number | null = null
const historyRequests = new Map<string, Promise<void>>()

export const useVersionControlStore = create<VersionControlState>((set, get) => ({
	workspaceKey: null,
	browserDirectory: null,
	fileRevision: 0,
	importPatch: entries => {
		invalidateDiffLoads()
		set({
			pastedPatch: entries, selection: null, comparison: null, activeFile: null, files: entries, loading: false, error: null,
			diff: { diffId: 'paste:' + latestDiffGeneration, totalFiles: entries.length, summary: summarizeDiffFiles(entries) },
			selectedFileIds: new Set(entries.filter(isSelectableFile).map(file => file.fileId))
		})
	},
	openLocalSource: async source => {
		const directory = new BrowserDirectory(source)
		get().repository?.dispose?.()
		get().disconnectAgent()
		set({ ...initialSession, browserDirectory: source.handle ? null : directory, workspaceKey: directory.key, fileRevision: 0, error: null, loading: !!source.handle })
		if (!source.handle) return
		const root = source.handle
		let metadataRoot = false
		let repository: RepositoryDataSource | undefined
		try {
			try {
				await root.getDirectoryHandle('.git')
			} catch (error) {
				if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error
				await Promise.all([root.getFileHandle('HEAD'), root.getDirectoryHandle('objects'), root.getFileHandle('config')])
				metadataRoot = true
			}
			const { BrowserGitRepository } = await import('./browser-git-repository')
			if (get().workspaceKey !== directory.key) return
			repository = new BrowserGitRepository(directory, root, metadataRoot)
			set({ repository, browserDirectory: metadataRoot ? null : directory })
			const overview = await repository.connectHistory()
			if (get().repository === repository) await activateRepository(set, get, repository, overview, metadataRoot ? null : directory)
		} catch (error) {
			if (get().workspaceKey !== directory.key) return
			if (repository && get().overview) {
				set({ loading: false, error: message(error) })
				return
			}
			repository?.dispose?.()
			const missing = !repository && error instanceof DOMException && error.name === 'NotFoundError'
			const gitFile = !repository && error instanceof DOMException && error.name === 'TypeMismatchError'
			set({ browserDirectory: metadataRoot ? null : directory, repository: null, overview: null, loading: false, error: missing ? null : gitFile ? 'Git 元数据位于独立目录，请通过 Agent 打开历史' : message(error) })
		}
	},
	authorizeLocalEditing: async () => {
		const repository = get().repository
		if (repository?.source !== 'local-agent' || get().overview?.isBare) return false
		const directory = await BrowserDirectory.pick('readwrite')
		if (get().repository !== repository) return false
		set({ browserDirectory: directory })
		return true
	},
	disconnectAgent: () => {
		invalidateDiffLoads()
		invalidateHistoryLoads()
		const bridge = get().agentBridge
		if (bridge) bridge.onDisconnect = null
		bridge?.close()
		set({ ...initialSession, agentBridge: null, connection: 'idle', expectedNonce: null, loading: false })
	},
	agentBridge: null,
	connection: 'idle',
	expectedNonce: null,
	error: null,
	...initialSession,
	search: '',
	group: 'all',
	conflictPerspective: 'base-to-ours',
	loading: false,

	setLaunch: nonce => set({ connection: 'launching', expectedNonce: nonce, error: null }),

	connect: async callback => {
		if (!get().expectedNonce || callback.nonce !== get().expectedNonce) return
		invalidateDiffLoads()
		invalidateHistoryLoads()
		if (callback.error === 'agent_busy') {
			set({ connection: 'error', expectedNonce: null, error: 'Agent 正被快传或另一个版本控制器会话占用，请先关闭它。' })
			return
		}
		set({ connection: 'connecting', error: null })
		const bridge = new VersionControlBridge()
		try {
			await bridge.connect(callback)
			if (get().expectedNonce !== callback.nonce) { bridge.close(); return }
			bridge.onDisconnect = () => {
				if (get().agentBridge === bridge) {
					get().disconnectAgent()
					set({ error: get().browserDirectory ? 'Agent 已断开，本地文件仍可继续使用。' : 'Agent 已断开，请重新连接。' })
				}
			}
			get().agentBridge?.close()
			set({ agentBridge: bridge, connection: 'connected', expectedNonce: null })
		} catch (error) {
			bridge.close()
			if (get().expectedNonce === callback.nonce) set({ connection: 'error', expectedNonce: null, error: message(error) })
		}
	},

	openRemoteRepository: async url => {
		invalidateDiffLoads()
		return run(set, async () => {
			const repository = await GitHubRestRepositoryDataSource.open(url)
			const overview = await repository.connectHistory()
			rememberGitHub(overview.displayName)
			await activateRepository(set, get, repository, overview, null)
		})
	},

	selectRepository: async () => {
		invalidateDiffLoads()
		return run(set, async () => {
			const bridge = required(get().agentBridge, 'Agent 尚未连接')
			const selected = await bridge.selectRepository()
			if (selected.cancelled) return
			if (selected.candidates?.length) {
				set({ candidates: selected.candidates, error: null })
				return
			}
			if (!selected.repositoryId || !selected.overview) return
			if (get().agentBridge !== bridge) return
			const repository = new LocalAgentRepositoryDataSource(bridge, selected.repositoryId)
			await activateRepository(set, get, repository, selected.overview, null)
		})
	},

	chooseRepositoryCandidate: async candidateId => {
		invalidateDiffLoads()
		return run(set, async () => {
			const bridge = required(get().agentBridge, 'Agent 尚未连接')
			const selected = await bridge.openRepositoryCandidate(candidateId)
			if (selected.cancelled || !selected.repositoryId || !selected.overview) return
			if (get().agentBridge !== bridge) return
			const repository = new LocalAgentRepositoryDataSource(bridge, selected.repositoryId)
			await activateRepository(set, get, repository, selected.overview, null)
		})
	},

	connectHistory: async () => {
		return run(set, async () => {
			const repository = required(get().repository, '尚未打开项目')
			const overview = await repository.connectHistory()
			const historyGeneration = invalidateHistoryLoads()
			set({ overview, commits: [], historyCursor: null, historyHasMore: false })
			await loadHistory(get, set, true, historyGeneration)
		})
	},

	closeRepository: async () => {
		invalidateDiffLoads()
		invalidateHistoryLoads()
		return run(set, async () => {
			const { repository } = get()
			if (repository) await repository.close().catch(() => {})
			repository?.dispose?.()
			get().disconnectAgent()
			set({ ...initialSession, browserDirectory: null, workspaceKey: null, candidates: [] })
		})
	},

	loadBranches: async () => {
		const { repository, branchesLoaded, branchesLoading } = get()
		if (!repository?.getBranches || branchesLoaded || branchesLoading) return
		set({ branchesLoading: true, error: null })
		try {
			const branches = await repository.getBranches()
			if (get().repository === repository) set({ branches, branchesLoaded: true })
		} catch (error) {
			if (get().repository === repository) set({ error: message(error) })
		} finally {
			if (get().repository === repository) set({ branchesLoading: false })
		}
	},

	loadMoreHistory: async () => run(set, () => loadHistory(get, set, false, latestHistoryGeneration)),

	setBranchFilter: branchRefs => {
		const branches = get().branches
		const branchFilter = normalizeBranchFilter(branchRefs, branches)
		if (sameStrings(branchFilter, get().branchFilter)) return
		invalidateDiffLoads()
		const generation = invalidateHistoryLoads()
		set({
			branchFilter,
			pastedPatch: null,
			commits: [],
			historyCursor: null,
			historyHasMore: false,
			selection: null,
			comparison: null,
			diff: null,
			files: [],
			selectedFileIds: new Set<number>(),
			activeFile: null,
			loading: true,
			error: null
		})
		branchFilterTimer = window.setTimeout(() => {
			branchFilterTimer = null
			void loadHistory(get, set, true, generation).then(
				() => generation === latestHistoryGeneration && set({ loading: false }),
				error => generation === latestHistoryGeneration && set({ loading: false, error: message(error) })
			)
		}, BRANCH_FILTER_DEBOUNCE_MS)
	},

	setSearch: async query => {
		const generation = invalidateHistoryLoads()
		return run(set, async () => {
			set({ search: query, commits: [], historyCursor: null, historyHasMore: false })
			await loadHistory(get, set, true, generation)
		})
	},

	selectVersion: async selection => {
		set({ selection, comparison: null, group: selection.kind === 'working-tree' ? get().group : 'all' })
		await scheduleDiff(set, generation => openSelection(get, set, selection, generation))
	},

	compareWith: async current => {
		const old = get().selection
		if (!old || sameSelection(old, current)) return
		const comparison = old.kind === 'working-tree' && current.kind === 'commit' ? { old: current, current: old } : { old, current }
		set({ comparison })
		await scheduleDiff(set, generation => openComparison(get, set, comparison.old, comparison.current, generation))
	},

	clearComparison: async () => {
		const selection = get().selection
		if (!selection) return
		set({ comparison: null })
		await scheduleDiff(set, generation => openSelection(get, set, selection, generation))
	},

	setGroup: async group => {
		set({ group })
		const selection = get().selection
		if (selection?.kind === 'working-tree' && !get().comparison)
			await scheduleDiff(set, generation => openSelection(get, set, selection, generation))
	},

	refresh: async () => {
		get().browserDirectory?.refresh()
		set({ fileRevision: get().fileRevision + 1 })
		if (get().pastedPatch || !get().repository) return
		const selectedPaths = new Set(
			get()
				.files.filter(file => get().selectedFileIds.has(file.fileId))
				.map(file => file.path)
		)
		const activePath = get().activeFile?.path
		await scheduleDiff(set, async generation => {
			const repository = required(get().repository, '尚未打开项目')
			const selection = get().selection
			const comparison = get().comparison
			const hadBranchesLoaded = get().branchesLoaded
			const overview = await repository.refresh()
			const branches = hadBranchesLoaded && repository.getBranches ? await repository.getBranches() : []
			if (!isLatestDiff(generation)) return
			const historyGeneration = invalidateHistoryLoads()
			set({
				overview,
				branches,
				branchesLoaded: hadBranchesLoaded && Boolean(repository.getBranches),
				branchesLoading: false,
				branchFilter: normalizeBranchFilter(get().branchFilter, branches),
				commits: [],
				historyCursor: null,
				historyHasMore: false
			})
			await loadHistory(get, set, true, historyGeneration)
			if (!isLatestDiff(generation)) return
			updateWorkingTreeStatus(get, set, repository, overview)
			const supportsWorkingTree = overview.capabilities?.hasWorkingTree !== false && !overview.isBare
			const fallback = supportsWorkingTree
				? ({ kind: 'working-tree', label: '工作区' } as VersionSelection)
				: get().commits[0]
					? ({ kind: 'commit', commit: get().commits[0] } as VersionSelection)
					: null
			const valid = selection?.kind === 'commit' && !get().commits.some(item => item.hash === selection.commit.hash) ? fallback : selection
			set({ selection: valid || null })
			if (!valid) return
			const comparisonOldHash = comparison?.old.kind === 'commit' ? comparison.old.commit.hash : null
			if (comparison && comparisonOldHash && get().commits.some(item => item.hash === comparisonOldHash))
				await openComparison(get, set, comparison.old, comparison.current, generation)
			else await openSelection(get, set, valid, generation)
			if (!isLatestDiff(generation)) return
			const refreshedFiles = get().files
			set({
				selectedFileIds: new Set(
					refreshedFiles.filter(file => selectedPaths.has(file.path) && isSelectableFile(file)).map(file => file.fileId)
				),
				activeFile: activePath ? refreshedFiles.find(file => file.path === activePath) || null : null
			})
		})
	},

	toggleFile: fileId =>
		set(state => {
			const selected = new Set(state.selectedFileIds)
			if (selected.has(fileId)) selected.delete(fileId)
			else selected.add(fileId)
			return { selectedFileIds: selected }
		}),

	toggleFiles: (fileIds, selected) =>
		set(state => {
			const next = new Set(state.selectedFileIds)
			for (const fileId of fileIds) selected ? next.add(fileId) : next.delete(fileId)
			return { selectedFileIds: next }
		}),

	invertFiles: fileIds =>
		set(state => {
			const next = new Set(state.selectedFileIds)
			for (const fileId of fileIds) next.has(fileId) ? next.delete(fileId) : next.add(fileId)
			return { selectedFileIds: next }
		}),

	openFile: activeFile => set({ activeFile }),
	setPerspective: conflictPerspective => set({ conflictPerspective }),

	clearError: () => set({ error: null }),
	clearCandidates: () => set({ candidates: [] }),
	disconnect: () => {
		invalidateDiffLoads()
		invalidateHistoryLoads()
		get().repository?.dispose?.()
		get().agentBridge?.close()
		set({ browserDirectory: null, workspaceKey: null, agentBridge: null, connection: 'idle', expectedNonce: null, error: null, ...initialSession, candidates: [] })
	}
}))

function updateWorkingTreeStatus(get: () => VersionControlState, set: (partial: Partial<VersionControlState>) => void, repository: RepositoryDataSource, overview: RepositoryOverview) {
	if (overview.isBare) return
	void repository.getWorkingTreeStatus?.().then(status => {
		if (get().repository === repository && get().overview === overview) set({ overview: { ...overview, ...status } })
	}, error => {
		if (get().repository === repository && get().overview === overview) set({ error: '读取工作区状态失败：' + message(error) })
	})
}

async function activateRepository(
	set: (partial: Partial<VersionControlState>) => void, get: () => VersionControlState,
	repository: RepositoryDataSource, overview: RepositoryOverview, directory: BrowserDirectory | null
) {
	if (get().repository !== repository) get().repository?.dispose?.()
	const generation = invalidateHistoryLoads()
	set({ ...initialSession, browserDirectory: directory, workspaceKey: repository.key, repository, overview, search: '', group: 'all', loading: true })
	try {
		await loadHistory(get, set, true, generation)
		if (get().repository === repository) updateWorkingTreeStatus(get, set, repository, overview)
		const first = get().commits[0]
		if (generation === latestHistoryGeneration && (overview.isBare || repository.source === 'github-rest') && first) await get().selectVersion({ kind: 'commit', commit: first })
	} finally {
		if (generation === latestHistoryGeneration) set({ loading: false })
	}
}

async function loadHistory(
	get: () => VersionControlState,
	set: (partial: Partial<VersionControlState>) => void,
	reset: boolean,
	generation: number
) {
	const { repository, search, branchFilter } = get()
	if (!repository) return
	const cursor = reset ? null : get().historyCursor
	if (!reset && !get().historyHasMore) return
	const key = `${generation}:${repository.key}:${search}:${JSON.stringify(branchFilter)}:${cursor || 'start'}`
	let request = historyRequests.get(key)
	if (!request) {
		request = repository.getHistory(search, cursor, undefined, branchFilter).then(page => {
			if (
				generation !== latestHistoryGeneration ||
				get().repository !== repository ||
				get().search !== search ||
				!sameStrings(get().branchFilter, branchFilter)
			)
				return
			if (!reset && get().historyCursor !== cursor) return
			set({ commits: reset ? page.items : [...get().commits, ...page.items], historyCursor: page.nextCursor, historyHasMore: page.nextCursor !== null })
		})
		historyRequests.set(key, request)
	}
	try {
		await request
	} catch (error) {
		if (generation === latestHistoryGeneration) throw error
	} finally {
		if (historyRequests.get(key) === request) historyRequests.delete(key)
	}
}

async function openSelection(
	get: () => VersionControlState,
	set: (partial: Partial<VersionControlState>) => void,
	selection: VersionSelection,
	generation: number
) {
	const overview = required(get().overview, '仓库状态不可用')
	if (selection.kind === 'working-tree') {
		const oldRevision: RevisionRef = overview.headHash ? { kind: 'commit', oid: overview.headHash } : { kind: 'empty' }
		await openDiff(get, set, oldRevision, { kind: 'working-tree' }, get().group, generation)
		return
	}
	const commit = selection.commit
	const oldRevision: RevisionRef = commit.parentHashes[0] ? { kind: 'commit', oid: commit.parentHashes[0] } : { kind: 'empty' }
	const newRevision: RevisionRef = commit.isStash ? { kind: 'stash', oid: commit.hash } : { kind: 'commit', oid: commit.hash }
	await openDiff(get, set, oldRevision, newRevision, 'all', generation)
}

async function openComparison(
	get: () => VersionControlState,
	set: (partial: Partial<VersionControlState>) => void,
	old: VersionSelection,
	current: VersionSelection,
	generation: number
) {
	await openDiff(get, set, revisionFor(old), revisionFor(current), 'all', generation)
}

function revisionFor(selection: VersionSelection): RevisionRef {
	if (selection.kind === 'working-tree') return { kind: 'working-tree' }
	return selection.commit.isStash ? { kind: 'stash', oid: selection.commit.hash } : { kind: 'commit', oid: selection.commit.hash }
}

async function openDiff(
	get: () => VersionControlState,
	set: (partial: Partial<VersionControlState>) => void,
	oldRevision: RevisionRef,
	newRevision: RevisionRef,
	group: WorkingTreeGroup,
	generation: number
) {
	const repository = required(get().repository, '尚未打开项目')
	const diff = await repository.openDiff(oldRevision, newRevision, group)
	if (!isLatestDiff(generation)) return
	const firstPage = await repository.getDiffFiles(diff.diffId, null)
	if (!isLatestDiff(generation)) return
	set({
		diff,
		files: firstPage.items,
		selectedFileIds: new Set(firstPage.items.filter(isSelectableFile).map(file => file.fileId)),
		activeFile: null
	})
	let cursor = firstPage.nextCursor
	while (cursor !== null) {
		const page = await repository.getDiffFiles(diff.diffId, cursor)
		if (!isLatestDiff(generation)) return
		const state = get()
		const files = [...state.files, ...page.items]
		const selectedFileIds = new Set(state.selectedFileIds)
		for (const file of page.items) {
			if (isSelectableFile(file)) selectedFileIds.add(file.fileId)
		}
		set({ files, selectedFileIds })
		cursor = page.nextCursor
	}
}

function normalizeBranchFilter(branchRefs: string[], branches: RepositoryBranch[]) {
	if (!branchRefs.length || !branches.length) return []
	const selected = new Set(branchRefs)
	return branches.filter(branch => selected.has(branch.id)).map(branch => branch.id)
}

function sameStrings(left: string[], right: string[]) {
	return left.length === right.length && left.every((value, index) => value === right[index])
}

async function scheduleDiff(
	set: (partial: Partial<VersionControlState>) => void,
	action: (generation: number) => Promise<void>
) {
	const generation = ++latestDiffGeneration
	set({ pastedPatch: null, loading: true, error: null, diff: null, files: [], selectedFileIds: new Set<number>(), activeFile: null })
	await new Promise(resolve => window.setTimeout(resolve, DIFF_INTENT_DEBOUNCE_MS))
	if (!isLatestDiff(generation)) return

	const queued = diffQueue.catch(() => undefined).then(async () => {
		if (!isLatestDiff(generation)) return
		try {
			await action(generation)
		} catch (error) {
			if (isLatestDiff(generation)) set({ error: message(error) })
		} finally {
			if (isLatestDiff(generation)) set({ loading: false })
		}
	})
	diffQueue = queued
	await queued
}

function invalidateDiffLoads() {
	latestDiffGeneration += 1
}

function invalidateHistoryLoads() {
	if (branchFilterTimer !== null) {
		window.clearTimeout(branchFilterTimer)
		branchFilterTimer = null
	}
	latestHistoryGeneration += 1
	return latestHistoryGeneration
}

function isLatestDiff(generation: number) {
	return generation === latestDiffGeneration
}

async function run(set: (partial: Partial<VersionControlState>) => void, action: () => Promise<void>) {
	set({ loading: true, error: null })
	try {
		await action()
	} catch (error) {
		set({ error: message(error) })
	} finally {
		set({ loading: false })
	}
}

function sameSelection(left: VersionSelection, right: VersionSelection) {
	return left.kind === right.kind && (left.kind === 'working-tree' || right.kind === 'working-tree' || left.commit.hash === right.commit.hash)
}

function required<T>(value: T | null | undefined, error: string): T {
	if (value == null) throw new Error(error)
	return value
}

function message(error: unknown) {
	return error instanceof Error ? error.message : String(error)
}
