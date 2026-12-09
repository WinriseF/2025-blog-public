import * as git from 'isomorphic-git'
import type { GitRef, GraphCommit, RepositoryBranch } from './types'

export type GitContext = { fs: git.FsClient; dir: string; gitdir: string; cache: object }
export async function optional<T>(read: Promise<T>) {
	try {
		return await read
	} catch (error) {
		if (['ENOENT', 'NotFoundError'].includes((error as { code: string }).code)) return null
		throw error
	}
}

export class BrowserGitHistory {
	readonly branches: RepositoryBranch[] = []
	private readonly refs = new Map<string, GitRef[]>()
	private readonly tips = new Map<string, string>()
	private readonly commits = new Map<string, GraphCommit>()
	private readonly shallow = new Set<string>()
	private stream: { key: string; rows: GraphCommit[]; walk: AsyncGenerator<GraphCommit>; done: boolean } | null = null
	constructor(private readonly ctx: GitContext) {}

	async load() {
		const { fs, gitdir } = this.ctx
		const text = async (file: string) => (await optional((fs as git.PromiseFsClient).promises.readFile(gitdir + '/' + file, 'utf8'))) as string | null
		const current = (await git.currentBranch(this.ctx)) ?? null
		const head = await optional(git.resolveRef({ ...this.ctx, ref: 'HEAD' }))
		if (head) this.add(head, { kind: 'head', name: current || 'HEAD' })
		for (const line of (await text('shallow'))?.trim().split('\n') ?? []) this.shallow.add(line)
		for (const [prefix, kind] of [
			['heads', 'branch'],
			['remotes', 'remote-branch'],
			['tags', 'tag']
		] as const) {
			for (const name of await git.listRefs({ ...this.ctx, filepath: 'refs/' + prefix })) {
				if (name.endsWith('^{}')) continue
				const id = 'refs/' + prefix + '/' + name
				let oid = await git.resolveRef({ ...this.ctx, ref: id })
				if (kind === 'tag') {
					try {
						oid = (await git.readCommit({ ...this.ctx, oid })).oid
					} catch (error) {
						// A tag can legally name a tree or blob.
						if (error instanceof git.Errors.ObjectTypeError) continue
						throw error
					}
				} else if (!(await text(id))?.startsWith('ref:')) {
					this.branches.push({ id, name, kind, current: kind === 'branch' && name === current })
				}
				this.tips.set(id, oid)
				this.add(oid, { kind, name })
			}
		}
		const stash = (await text('logs/refs/stash'))?.trimEnd().split('\n').reverse() ?? []
		stash.forEach((line, i) => {
			const oid = line.split(' ')[1]
			if (oid) this.add(oid, { kind: 'stash', name: 'stash@{' + i + '}' })
		})
		const live = new Set(this.branches.filter(b => b.kind === 'branch').map(b => b.name))
		for (const line of (await text('logs/HEAD'))?.trimEnd().split('\n').slice(-400).reverse() ?? []) {
			const match = /^([\da-f]{40}) ([\da-f]{40}) .*\tcheckout: moving from (\S+) to (\S+)$/.exec(line)
			if (!match) continue
			for (const [oid, name] of [
				[match[1], match[3]],
				[match[2], match[4]]
			]) {
				if (live.has(name) || name === 'HEAD' || name.startsWith('(') || /^[a-f\d]+$/i.test(name)) continue
				if (await optional(git.readCommit({ ...this.ctx, oid }))) {
					this.add(oid, { kind: 'deleted-branch', name })
					live.add(name)
				}
			}
		}
		return { head, current, stashCount: stash.length, tracking: await this.tracking(current, head) }
	}

	private async tracking(branch: string | null, head: string | null) {
		const status = { upstreamBranch: null as string | null, ahead: 0, behind: 0 }
		if (!branch || !head) return status
		const config = (key: string) => git.getConfig({ ...this.ctx, path: `branch.${branch}.${key}` })
		const [remote, merge] = await Promise.all([config('remote'), config('merge')])
		if (!remote || !merge) return status
		const ref = remote === '.' ? merge : 'refs/remotes/' + remote + '/' + merge.replace(/^refs\/heads\//, '')
		const upstream = this.tips.get(ref)
		if (!upstream) return status
		status.upstreamBranch = ref.replace(/^refs\/(heads|remotes)\//, '')
		if (upstream === head) return status

		const bases = new Set(await git.findMergeBase({ ...this.ctx, oids: [head, upstream] }))
		const reachable = async (tip: string) => {
			const seen = new Set<string>()
			const pending = [tip]
			while (pending.length) {
				const oid = pending.pop()!
				if (seen.has(oid) || bases.has(oid)) continue
				seen.add(oid)
				const row = await optional(this.read(oid))
				if (row) pending.push(...row.parentHashes)
			}
			return seen
		}
		const local = await reachable(head)
		const tracked = await reachable(upstream)
		let common = 0
		for (const oid of local) if (tracked.has(oid)) common++
		return { upstreamBranch: status.upstreamBranch, ahead: local.size - common, behind: tracked.size - common }
	}

	private add(oid: string, ref: GitRef) {
		const refs = this.refs.get(oid) ?? []
		refs.push(ref)
		this.refs.set(oid, refs)
	}
	private async read(oid: string) {
		let row = this.commits.get(oid)
		if (!row) {
			const { commit } = await git.readCommit({ ...this.ctx, oid })
			const refs = this.refs.get(oid) ?? []
			row = {
				hash: oid,
				shortHash: oid.slice(0, 7),
				parentHashes: commit.parent,
				author: commit.author.name,
				message: commit.message
					.trim()
					.split(/\r?\n\s*\r?\n/)[0]
					.replace(/\r?\n/g, ' '),
				timestampMs: commit.committer.timestamp * 1000,
				refs,
				isStash: refs.some(r => r.kind === 'stash')
			}
			this.commits.set(oid, row)
		}
		return row
	}

	private async *walk(tips: string[]): AsyncGenerator<GraphCommit> {
		let roots = [...new Set(tips)]
		// A recent tag or tracking branch on this linear chain is already reachable.
		// Collapse those roots without walking the entire repository before page one.
		if (roots.length > 1) {
			const first = roots[0]
			const other = new Set(roots.slice(1))
			let cursor = first
			for (let step = 0; step < 48 && other.size; step++) {
				const row = await this.read(cursor)
				if (row.parentHashes.length !== 1 || this.shallow.has(cursor)) break
				cursor = row.parentHashes[0]
				other.delete(cursor)
			}
			roots = [first, ...other]
		}
		const seen = new Set<string>()
		// Linear histories can yield immediately. Branches require child counts before
		// emitting a common ancestor, even when commit clocks are out of order.
		while (roots.length === 1) {
			const oid = roots[0]
			if (seen.has(oid)) return
			seen.add(oid)
			const row = await this.read(oid)
			yield row
			roots = this.shallow.has(oid) ? [] : [...row.parentHashes]
		}
		const children = new Map<string, number>()
		const rows: GraphCommit[] = []
		while (roots.length) {
			const oid = roots.pop()!
			if (seen.has(oid)) continue
			seen.add(oid)
			const row = await this.read(oid)
			rows.push(row)
			if (this.shallow.has(oid)) continue
			for (const parent of row.parentHashes) {
				children.set(parent, (children.get(parent) ?? 0) + 1)
				roots.push(parent)
			}
		}
		const ready = rows.filter(row => !children.has(row.hash))
		while (ready.length) {
			ready.sort((a, b) => a.timestampMs - b.timestampMs || b.hash.localeCompare(a.hash))
			const row = ready.pop()!
			yield row
			if (this.shallow.has(row.hash)) continue
			for (const parent of row.parentHashes) {
				const remaining = children.get(parent)! - 1
				children.set(parent, remaining)
				if (!remaining) ready.push(this.commits.get(parent)!)
			}
		}
	}

	async page(query: string | null, cursor: string | null, limit = 48, branches: string[] = []) {
		const key = JSON.stringify([query, branches])
		if (this.stream?.key !== key) {
			const tips = branches.length ? branches.flatMap(id => this.tips.get(id) ?? []) : [...this.refs.keys()]
			this.stream = { key, rows: [], walk: this.walk(tips), done: false }
		}
		const stream = this.stream
		const start = Number(cursor ?? 0)
		const terms = query?.toLowerCase().trim().split(/\s+/) ?? []
		while (!stream.done && stream.rows.length <= start + limit) {
			const next = await stream.walk.next()
			if (this.stream !== stream) return { items: [], nextCursor: null }
			if (next.done) {
				stream.done = true
				break
			}
			const row = next.value
			const fields = [row.hash, row.message, row.author, ...row.refs.map(r => r.name)].map(s => s.toLowerCase())
			if (terms.every(term => fields.some(f => f.includes(term)))) stream.rows.push(row)
		}
		return { items: stream.rows.slice(start, start + limit), nextCursor: stream.rows.length > start + limit ? String(start + limit) : null }
	}
}
