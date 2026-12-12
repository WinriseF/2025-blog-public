import { useState } from 'react'
import { Check, Pencil } from 'lucide-react'
import { toast } from 'sonner'
import { splitDocumentName } from '@/lib/markdown-library'

type Props = {
	name: string
	disabled: boolean
	mode: 'draft' | 'file' | 'alias'
	onRename: (name: string) => void
}

export function DocumentName({ name, disabled, mode, onRename }: Props) {
	const [editing, setEditing] = useState(false)
	const title = { draft: '重命名', file: '重命名原文件', alias: '修改显示名称，不更改原文件' }[mode]
	function commit(value: string) {
		setEditing(false)
		const next = value.trim()
		if (!next || next === name || disabled) return
		const { stem, extension } = splitDocumentName(next)
		if (!stem.trim() || /^\.+$|[\\/:*?"<>|\0]/i.test(next)) {
			toast.error('请输入有效的文件名')
			return
		}
		const fallback = mode === 'draft' ? '.md' : (name.match(/\.[^.]+$/)?.[0] ?? '')
		const result = extension ? next : next + fallback
		if (result !== name) onRename(result)
	}

	if (!editing || disabled)
		return (
			<h2 className='min-w-0'>
				<button
					type='button'
					title={title}
					disabled={disabled}
					className='hover:text-brand flex max-w-full items-center gap-1.5 py-2 font-semibold'
					onClick={() => setEditing(true)}
					onKeyDown={event => {
						if (event.key === 'F2') setEditing(true)
					}}>
					<span className='truncate'>{name}</span>
					<Pencil size={13} aria-hidden className='text-secondary shrink-0' />
				</button>
			</h2>
		)

	return (
		<form
			className='border-brand bg-article flex min-w-0 items-center rounded-lg border'
			onBlur={event => {
				if (event.currentTarget.contains(event.relatedTarget)) return
				if (mode === 'file') setEditing(false)
				else commit(event.currentTarget.filename.value)
			}}
			onSubmit={event => {
				event.preventDefault()
				commit(event.currentTarget.filename.value)
			}}>
			<input
				name='filename'
				aria-label='文件名'
				title={title}
				className='min-w-0 px-2 py-1 text-base font-semibold sm:text-sm'
				defaultValue={name}
				autoFocus
				onFocus={event => {
					const dot = name.lastIndexOf('.')
					event.currentTarget.setSelectionRange(0, dot > 0 ? dot : name.length)
				}}
				onKeyDown={event => {
					if (event.nativeEvent.isComposing) return
					if (event.key === 'Escape') {
						event.currentTarget.value = name
						setEditing(false)
					}
				}}
			/>
			<button
				type='submit'
				title={title}
				aria-label={title}
				className='text-brand grid size-10 shrink-0 place-items-center'
				onMouseDown={event => event.preventDefault()}>
				<Check size={16} />
			</button>
		</form>
	)
}
