import { useId, useRef, type ChangeEvent, type Ref } from 'react'
import { LoaderCircle, type LucideIcon } from 'lucide-react'
import { useFileDrop } from '@/hooks/use-file-drop'
import { cn } from '@/lib/utils'

export const fileDropHighlight = 'border-brand bg-brand/10 ring-2 ring-brand/20'

type FileInputProps = {
	accept?: string
	'aria-label'?: string
	multiple?: boolean
	disabled?: boolean
	onFiles: (files: File[]) => void
}

// Editors can reuse the same picker after the initial dropzone unmounts.
export function FileInput({ onFiles, ...input }: FileInputProps & { ref?: Ref<HTMLInputElement> }) {
	function choose({ currentTarget }: ChangeEvent<HTMLInputElement>) {
		const files = Array.from(currentTarget.files ?? [])
		currentTarget.value = ''
		// The tool may have become busy or disconnected while the picker was open.
		if (files.length && !currentTarget.matches(':disabled')) onFiles(files)
	}
	return <input {...input} type='file' hidden onChange={choose} />
}

type FileDropzoneProps = FileInputProps & {
	icon: LucideIcon
	title: string
	hint: string
	compact?: boolean
	loading?: boolean
}

export function FileDropzone({ icon, title, hint, compact, loading, ...picker }: FileDropzoneProps) {
	const input = useRef<HTMLInputElement>(null)
	const hintId = useId()
	const { dragging, dropProps } = useFileDrop(picker)
	const Icon = loading ? LoaderCircle : icon
	return (
		<div {...dropProps} className={cn('min-w-0', picker.disabled && 'cursor-wait')}>
			<FileInput {...picker} ref={input} />
			<button
				type='button'
				disabled={picker.disabled}
				aria-label={title}
				aria-describedby={hintId}
				aria-busy={loading}
				data-dragging={dragging || undefined}
				onClick={() => input.current?.click()}
				className={cn(
					'group flex w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed text-center motion-safe:transition motion-safe:duration-200',
					'focus-visible:ring-brand/60 outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60',
					compact ? 'bg-brand/5 min-h-36 p-4 sm:min-h-44' : 'bg-background/25 min-h-[280px] p-8 max-sm:min-h-[220px] max-sm:p-6',
					dragging ? 'border-brand bg-brand/10' : 'border-brand/30 hover:border-brand/55 hover:bg-brand/10',
					!compact && (dragging ? 'motion-safe:scale-[1.01]' : 'motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[.995]')
				)}>
				<span
					className={cn(
						'bg-brand/10 text-brand group-hover:bg-brand/15 pointer-events-none grid shrink-0 place-items-center motion-safe:transition',
						compact ? 'size-11 rounded-full sm:size-12' : 'mb-3 size-20 rounded-2xl max-sm:size-16',
						dragging && !compact && 'motion-safe:-translate-y-[3px] motion-safe:scale-[1.06]'
					)}>
					<Icon size={compact ? 23 : 36} strokeWidth={compact ? 2 : 1.7} aria-hidden className={loading ? 'motion-safe:animate-spin' : undefined} />
				</span>
				<span
					className={cn('text-primary pointer-events-none max-w-full font-semibold', compact ? 'truncate' : 'text-lg text-balance max-sm:text-base')}
					title={title}>
					{title}
				</span>
				<span id={hintId} className={cn('text-secondary pointer-events-none text-balance', compact ? 'text-xs leading-5' : 'text-sm')}>
					{hint}
				</span>
			</button>
		</div>
	)
}
