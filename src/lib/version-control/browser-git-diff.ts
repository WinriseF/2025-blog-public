import * as git from 'isomorphic-git'
import { FileSystem } from 'isomorphic-git/models'
import { GitIndexManager } from 'isomorphic-git/managers'
import { createTwoFilesPatch, diffLines } from 'diff'
import { summarizeDiffFiles } from './diff-summary'
import type { GitContext } from './browser-git-history'
import {
	EXPORT_SIDE_LIMIT,
	PREVIEW_SIDE_LIMIT,
	type ConflictPerspective,
	type DiffFile,
	type PreviewContent,
	type PreviewMode,
	type RevisionRef,
	type WorkingTreeGroup
} from './types'

type Side = { oid?: string; file?: File; mode: number }
type Tree = Map<string, Side>
type Change = { file: DiffFile; old?: Side; next?: Side; stages?: (Side | undefined)[] }
type IndexEntry = { path: string; oid: string; mode: number; size: number; mtimeSeconds: number; mtimeNanoseconds: number; flags: { stage: number } }
const decoder = new TextDecoder()
const encoder = new TextEncoder()
function same(a?: Side, b?: Side) {
	return a === b || (!!a && !!b && !!a.oid && a.oid === b.oid && a.mode === b.mode)
}

// Git patch names with control characters need C-style quoting.
function patchPath(path: string) {
	return /[\x00-\x1f\x7f"\\]/.test(path)
		? '"' + path.replace(/[\x00-\x1f\x7f"\\]/g, char => '\\' + char.charCodeAt(0).toString(8).padStart(3, '0')) + '"'
		: path
}

function pairRename(added: Change, removed: Change) {
	added.old = removed.old
	added.file.oldPath = removed.file.path
	added.file.status = 'Renamed'
	added.file.groups = [...new Set([...removed.file.groups, ...added.file.groups])]
}

export class BrowserGitDiff {
	private sessions = new Map<string, Change[]>()
	private treeCache = new Map<string, git.TreeObject>()
	constructor(
		private ctx: GitContext,
		private root: FileSystemDirectoryHandle
	) {}
	private async tree(oid?: string) {
		const files: Tree = new Map()
		if (!oid) return files
		const visit = async (tree: string, prefix: string) => {
			let entries = this.treeCache.get(tree)
			if (!entries) {
				entries = (await git.readTree({ ...this.ctx, oid: tree })).tree
				this.treeCache.set(tree, entries)
			}
			for (const entry of entries) {
				const path = prefix + entry.path
				if (entry.type === 'tree') await visit(entry.oid, path + '/')
				else files.set(path, { oid: entry.oid, mode: parseInt(entry.mode, 8) })
			}
		}
		await visit(oid, '')
		return files
	}

	private scanning?: ReturnType<BrowserGitDiff['scanWorkspace']>
	workspace(head?: string) {
		this.scanning ??= this.scanWorkspace(head).finally(() => {
			this.scanning = undefined
		})
		return this.scanning
	}
	private async scanWorkspace(head?: string) {
		const base = await this.tree(head)
		const staged: Tree = new Map()
		const conflicts = new Map<string, (Side | undefined)[]>()
		const stats = new Map<string, IndexEntry>()
		await GitIndexManager.acquire({ fs: new FileSystem(this.ctx.fs), gitdir: this.ctx.gitdir, cache: this.ctx.cache }, index => {
			for (const entry of index.entriesFlat as IndexEntry[]) {
				const side = { oid: entry.oid, mode: entry.mode }
				if (entry.flags.stage) {
					const stages = conflicts.get(entry.path) ?? []
					stages[entry.flags.stage] = side
					conflicts.set(entry.path, stages)
				} else {
					staged.set(entry.path, side)
					stats.set(entry.path, entry)
				}
			}
		})
		const work: Tree = new Map()
		const tracked = new Set([...base.keys(), ...staged.keys(), ...conflicts.keys()])
		for (const path of [...tracked]) {
			for (let pos = path.indexOf('/'); pos >= 0; pos = path.indexOf('/', pos + 1)) tracked.add(path.slice(0, pos))
		}
		const visit = async (directory: FileSystemDirectoryHandle, prefix: string) => {
			const handle = directory as FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemHandle> }
			for await (const child of handle.values()) {
				if (child.name === '.git') continue
				const path = prefix + child.name
				const entry = stats.get(path)
				const ignorePath = child.kind === 'directory' ? path + '/' : path
				if (!tracked.has(path) && (await git.isIgnored({ ...this.ctx, filepath: ignorePath }))) continue
				if (child.kind === 'directory') {
					if (entry?.mode === 0o160000) work.set(path, staged.get(path)!)
					else await visit(child as FileSystemDirectoryHandle, path + '/')
				} else {
					const file = await (child as FileSystemFileHandle).getFile()
					const side: Side = { file, mode: entry?.mode ?? 0o100644 }
					if (entry && entry.size === file.size && entry.mtimeSeconds * 1000 + Math.floor(entry.mtimeNanoseconds / 1000000) === file.lastModified)
						side.oid = entry.oid
					else if (entry && entry.size === file.size && file.size <= EXPORT_SIDE_LIMIT)
						side.oid = (await git.hashBlob({ object: new Uint8Array(await file.arrayBuffer()) })).oid
					work.set(path, side)
				}
			}
		}
		await visit(this.root, '')
		const paths = new Set([...base.keys(), ...staged.keys(), ...work.keys(), ...conflicts.keys()])
		const groups = new Map<string, WorkingTreeGroup[]>()
		for (const path of paths) {
			const collection: WorkingTreeGroup[] = []
			if (conflicts.has(path)) collection.push('conflicted')
			else {
				if (!same(base.get(path), staged.get(path))) collection.push('staged')
				if (!staged.has(path) && work.has(path)) collection.push('untracked')
				else if (!same(staged.get(path), work.get(path))) collection.push('unstaged')
			}
			if (collection.length) groups.set(path, collection)
		}
		return { base, staged, work, conflicts, groups }
	}

	private async bytes(side?: Side) {
		if (!side) return new Uint8Array()
		if (side.mode === 0o160000) return encoder.encode('Subproject commit ' + side.oid + '\n')
		if (side.file) return new Uint8Array(await side.file.arrayBuffer())
		return (await git.readBlob({ ...this.ctx, oid: side.oid! })).blob
	}

	async open(old: RevisionRef, next: RevisionRef, group: WorkingTreeGroup, head?: string) {
		const local = [old.kind, next.kind].some(k => k === 'working-tree' || k === 'index')
		const workspace = local ? await this.workspace(head) : null
		const resolve = async (rev: RevisionRef) => {
			if (rev.kind === 'index') return workspace!.staged
			if (rev.kind === 'working-tree') return workspace!.work
			if (rev.kind === 'empty') return new Map<string, Side>()
			if (rev.oid === head && workspace) return workspace.base
			const tree = await this.tree(rev.oid)
			if (rev.kind === 'stash') {
				const { commit } = await git.readCommit({ ...this.ctx, oid: rev.oid })
				if (commit.parent[2]) for (const [path, side] of await this.tree(commit.parent[2])) tree.set(path, side)
			}
			return tree
		}
		const a = group === 'unstaged' || group === 'untracked' ? workspace!.staged : await resolve(old)
		const b = group === 'staged' ? workspace!.staged : await resolve(next)
		const rows: Change[] = []
		for (const path of [...new Set([...a.keys(), ...b.keys(), ...(workspace?.conflicts.keys() ?? [])])].sort()) {
			const before = a.get(path),
				after = b.get(path),
				stages = workspace?.conflicts.get(path)
			if (same(before, after) && !stages) continue
			const groups = workspace?.groups.get(path) ?? []
			if (group !== 'all' && !groups.includes(group)) continue
			const status = stages ? 'Conflicted' : !before ? 'Added' : !after ? 'Deleted' : 'Modified'
			const file: DiffFile = {
				fileId: 0,
				path,
				oldPath: null,
				status,
				groups,
				additions: 0,
				deletions: 0,
				isBinary: false,
				isSubmodule: (before?.mode ?? after?.mode) === 0o160000,
				previewTooLarge: false,
				exportTooLarge: false,
				hasConflictViews: !!stages
			}
			rows.push({ file, old: before, next: after, stages })
		}
		// Pair moved blobs by identity before reading text or calculating stats.
		const removed = new Map<string, Change[]>()
		for (const row of rows)
			if (row.file.status === 'Deleted' && row.old?.oid) {
				const matches = removed.get(row.old.oid) ?? []
				matches.push(row)
				removed.set(row.old.oid, matches)
			}
		const paired = new Set<Change>()
		for (const row of rows)
			if (row.file.status === 'Added') {
				if (!row.next!.oid && removed.size && row.next!.file && row.next!.file.size <= EXPORT_SIDE_LIMIT)
					row.next!.oid = (await git.hashBlob({ object: await this.bytes(row.next) })).oid
				const match = removed.get(row.next!.oid ?? '')?.shift()
				if (match) {
					pairRename(row, match)
					paired.add(match)
				}
			}
		// Compare line content for edited moves, with the same 50% threshold as Git.
		// Limit the rename search so a bulk replacement cannot trigger quadratic I/O.
		const additions = rows.filter(row => row.file.status === 'Added')
		const deletions = rows.filter(row => row.file.status === 'Deleted' && !paired.has(row))
		if (additions.length * deletions.length <= 200 && additions.length && deletions.length) {
			const candidates: { added: Change; deleted: Change; score: number }[] = []
			let remainingBytes = 8 * 1024 * 1024
			const signatures = new Map<Side, { lines: Map<string, number>; length: number } | null>()
			const signature = async (side: Side) => {
				if (signatures.has(side)) return signatures.get(side)
				if (remainingBytes <= 0) return null
				const bytes = side.file && side.file.size > PREVIEW_SIDE_LIMIT ? null : await this.bytes(side)
				let result = null
				if (bytes && bytes.length <= Math.min(remainingBytes, PREVIEW_SIDE_LIMIT) && !bytes.subarray(0, 8192).includes(0)) {
					remainingBytes -= bytes.length
					const text = decoder.decode(bytes)
					const lines = new Map<string, number>()
					for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) lines.set(line, (lines.get(line) ?? 0) + 1)
					result = { lines, length: text.length }
				}
				signatures.set(side, result)
				return result
			}
			for (const added of additions) {
				const right = await signature(added.next!)
				if (!right) continue
				for (const deleted of deletions) {
					const left = await signature(deleted.old!)
					if (!left || added.next!.mode !== deleted.old!.mode) continue
					let common = 0
					for (const [line, count] of left.lines) common += line.length * Math.min(count, right.lines.get(line) ?? 0)
					const score = common / Math.max(left.length, right.length, 1)
					if (score >= 0.5) candidates.push({ added, deleted, score })
				}
			}
			for (const { added, deleted } of candidates.sort((a, b) => b.score - a.score)) {
				if (added.file.oldPath || paired.has(deleted)) continue
				pairRename(added, deleted)
				paired.add(deleted)
			}
		}
		const changes = rows.filter(row => !paired.has(row))
		for (const [id, row] of changes.entries()) {
			const f = row.file
			f.fileId = id
			if ((row.old?.file?.size ?? 0) > EXPORT_SIDE_LIMIT || (row.next?.file?.size ?? 0) > EXPORT_SIDE_LIMIT) {
				f.previewTooLarge = f.exportTooLarge = true
				continue
			}
			const original = await this.bytes(row.old),
				modified = await this.bytes(row.next)
			const size = Math.max(original.length, modified.length)
			f.previewTooLarge = size > PREVIEW_SIDE_LIMIT
			f.exportTooLarge = size > EXPORT_SIDE_LIMIT
			f.isBinary = original.subarray(0, 8192).includes(0) || modified.subarray(0, 8192).includes(0)
			if (!f.isBinary && !f.exportTooLarge && !same(row.old, row.next)) {
				const changes = diffLines(decoder.decode(original), decoder.decode(modified), { timeout: 3000 })
				if (!changes) throw new Error('差异统计超时，可使用 Agent 打开此仓库')
				for (const part of changes) {
					if (part.added) f.additions += part.count
					if (part.removed) f.deletions += part.count
				}
			}
		}
		const diffId = crypto.randomUUID()
		this.sessions.set(diffId, changes)
		if (this.sessions.size > 3) this.sessions.delete(this.sessions.keys().next().value!)
		const summary = summarizeDiffFiles(changes.map(r => r.file))
		return { diffId, summary, totalFiles: changes.length }
	}

	files(id: string, cursor: string | null, limit = 96) {
		const rows = this.sessions.get(id)
		if (!rows) throw new Error('比较已失效，请刷新')
		const start = Number(cursor ?? 0),
			end = start + limit
		return { items: rows.slice(start, end).map(r => r.file), nextCursor: end < rows.length ? String(end) : null }
	}

	async preview(id: string, fileId: number, perspective: ConflictPerspective, mode: PreviewMode = 'full'): Promise<PreviewContent> {
		const row = this.sessions.get(id)?.[fileId]
		if (!row) throw new Error('比较已失效，请刷新')
		const f = row.file
		if (f.isBinary || f.exportTooLarge || (mode === 'full' && f.previewTooLarge)) throw new Error('文件超过文本预览范围')
		let before = row.old,
			after = row.next
		if (row.stages && perspective !== 'head-to-working') {
			before = row.stages[perspective === 'ours-to-theirs' ? 2 : 1]
			after = row.stages[perspective === 'base-to-ours' ? 2 : 3]
		}
		const left = await this.bytes(before),
			right = await this.bytes(after)
		const limit = mode === 'full' ? PREVIEW_SIDE_LIMIT : EXPORT_SIDE_LIMIT
		if (Math.max(left.length, right.length) > limit || left.subarray(0, 8192).includes(0) || right.subarray(0, 8192).includes(0))
			throw new Error('文件超过文本预览范围')
		const original = decoder.decode(left),
			modified = decoder.decode(right)
		if (mode !== 'patch') return { original, modified, mode: 'full' }
		const oldPath = f.oldPath ?? f.path
		const oldName = patchPath('a/' + oldPath),
			newName = patchPath('b/' + f.path)
		const headers = ['diff --git ' + oldName + ' ' + newName]
		if (!before && after) headers.push('new file mode ' + after.mode.toString(8))
		if (before && !after) headers.push('deleted file mode ' + before.mode.toString(8))
		if (before && after && before.mode !== after.mode) headers.push('old mode ' + before.mode.toString(8), 'new mode ' + after.mode.toString(8))
		if (f.oldPath) headers.push('rename from ' + patchPath(oldPath), 'rename to ' + patchPath(f.path))
		let patch = headers.join('\n') + '\n'
		if (original !== modified) {
			const body = createTwoFilesPatch(before ? oldName : '/dev/null', after ? newName : '/dev/null', original, modified, '', '', { context: 3, timeout: 5000 })
			if (!body) throw new Error('生成补丁超时')
			patch += body.slice(body.indexOf('--- '))
		}
		if (encoder.encode(patch).length > EXPORT_SIDE_LIMIT) throw new Error('补丁超过 32 MiB')
		return { original: patch, modified: '', mode: 'patch' }
	}
}
