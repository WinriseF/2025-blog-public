'use client'

import { useMemo, useState } from 'react'
import { Check, ChevronDown, GitBranch, Loader2 } from 'lucide-react'
import { useVersionControlStore } from '@/lib/version-control/store'
import type { RepositoryBranch } from '@/lib/version-control/types'

export function RepositoryBranchFilter() {
	const [open, setOpen] = useState(false)
	const branches = useVersionControlStore(state => state.branches)
	const loaded = useVersionControlStore(state => state.branchesLoaded)
	const loading = useVersionControlStore(state => state.branchesLoading)
	const selected = useVersionControlStore(state => state.branchFilter)
	const load = useVersionControlStore(state => state.loadBranches)
	const setFilter = useVersionControlStore(state => state.setBranchFilter)
	return (
		<details
			onToggle={event => {
				setOpen(event.currentTarget.open)
				if (event.currentTarget.open) void load()
			}}
			className='group relative min-w-0 flex-1'>
			<summary
				aria-label='筛选提交分支'
				className='border-border bg-article/55 text-secondary hover:text-primary group-open:border-brand/50 group-open:text-primary flex h-7 cursor-pointer list-none items-center gap-1.5 rounded-lg border px-2 max-lg:h-9 [&::-webkit-details-marker]:hidden'>
				<GitBranch size={11} className='text-brand shrink-0' />
				<span className='min-w-0 flex-1 truncate font-mono text-[10px]'>{filterLabel(branches, selected)}</span>
				<ChevronDown size={11} className='shrink-0 transition-transform group-open:rotate-180' />
			</summary>
			{open && (
				<div className='border-primary/10 bg-bg from-article to-article/90 absolute top-full right-0 z-40 mt-1 max-h-72 w-full min-w-56 overflow-y-auto overscroll-contain rounded-lg border bg-linear-to-b p-1 shadow-lg'>
					<BranchOption label='全部分支' checked={!selected.length} onChange={() => setFilter([])} />
					{loading ? (
						<div className='text-secondary flex h-16 items-center justify-center gap-2 text-[10px]'>
							<Loader2 size={12} className='animate-spin' />
							正在读取分支…
						</div>
					) : loaded ? (
						<BranchGroups branches={branches} selected={selected} setFilter={setFilter} />
					) : null}
				</div>
			)}
		</details>
	)
}

function BranchGroups({ branches, selected, setFilter }: { branches: RepositoryBranch[]; selected: string[]; setFilter: (ids: string[]) => void }) {
	const groups = useMemo(() => {
		const local: RepositoryBranch[] = []
		const remote: RepositoryBranch[] = []
		for (const branch of branches) {
			if (branch.kind === 'branch') local.push(branch)
			else remote.push(branch)
		}
		return [
			{ title: '本地分支', items: local },
			{ title: '远程分支', items: remote }
		]
	}, [branches])
	const selectedSet = new Set(selected)
	const toggle = (id: string) => setFilter(selectedSet.has(id) ? selected.filter(item => item !== id) : [...selected, id])

	return groups.map(
		({ title, items }) =>
			items.length > 0 && (
				<div key={title} className='border-primary/10 mt-1 border-t pt-1'>
					<p className='text-secondary px-2 py-1 text-[9px]'>{title}</p>
					{items.map(branch => (
						<BranchOption
							key={branch.id}
							label={branch.name}
							checked={selectedSet.has(branch.id)}
							current={branch.current}
							onChange={() => toggle(branch.id)}
						/>
					))}
				</div>
			)
	)
}

function BranchOption({ label, checked, current, onChange }: { label: string; checked: boolean; current?: boolean; onChange: () => void }) {
	return (
		<label
			title={label}
			className='hover:bg-primary/5 has-checked:bg-brand/10 flex h-7 min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 text-[10px] transition-colors max-lg:h-10'>
			<span className='relative flex size-3 shrink-0'>
				<input
					type='checkbox'
					checked={checked}
					onChange={onChange}
					className='border-secondary/50 checked:border-brand checked:bg-brand focus-visible:outline-brand size-full cursor-pointer appearance-none rounded-[3px] border focus-visible:outline-2 focus-visible:outline-offset-2'
				/>
				{checked && <Check aria-hidden size={10} strokeWidth={3} className='text-bg pointer-events-none absolute inset-px' />}
			</span>
			<span className='min-w-0 flex-1 truncate font-mono'>{label}</span>
			{current && <span className='bg-brand/10 text-primary shrink-0 rounded px-1 py-0.5 text-[9px]'>当前</span>}
		</label>
	)
}

function filterLabel(branches: RepositoryBranch[], selected: string[]) {
	if (!selected.length) return '全部分支'
	if (selected.length === 1) return branches.find(branch => branch.id === selected[0])?.name || '1 个分支'
	return selected.length + ' 个分支'
}
