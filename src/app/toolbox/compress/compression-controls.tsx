import type { ComponentProps, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { SelectMenu, type SelectMenuOption } from '@/components/ui/select-menu'
import { cn } from '@/lib/utils'

export const imagePresets = [
	{ value: 'smart', label: '智能推荐', description: '兼顾速度、体积和画质' },
	{ value: 'smaller', label: '更小体积', description: '允许轻微画质损失，处理时间较长' },
	{ value: 'higher', label: '更高画质', description: '优先保留文字、界面和透明边缘的细节' }
] as const

type ButtonProps = ComponentProps<'button'> & {
	icon: LucideIcon
	variant?: 'primary' | 'secondary' | 'quiet'
}

const buttonStyles = {
	primary: 'bg-brand text-[#10252e] px-5 font-semibold shadow-sm enabled:hover:opacity-90',
	secondary: 'border-border bg-background/35 text-primary border px-5 font-semibold',
	quiet: 'border-border text-secondary enabled:hover:text-primary border px-4 font-medium'
}

export function CompressionButton({ icon: Icon, variant = 'secondary', className, children, ...props }: ButtonProps) {
	return (
		<button
			type='button'
			{...props}
			className={cn('flex items-center gap-2 rounded-xl py-3 transition disabled:cursor-not-allowed disabled:opacity-45', buttonStyles[variant], className)}>
			<Icon size={16} aria-hidden />
			{children}
		</button>
	)
}

type FieldProps<T extends string> = {
	title: string
	ariaLabel: string
	options: readonly (SelectMenuOption<T> & { description?: string })[]
	value: T
	onChange: (value: T) => void
	disabled: boolean
	hint?: string
	actions?: ReactNode
}

export function CompressionField<T extends string>({ title, hint, actions, ...menu }: FieldProps<T>) {
	const description = hint ?? menu.options.find(item => item.value === menu.value)?.description
	return (
		<div className={cn('min-w-0', actions && 'grid gap-x-3 sm:grid-cols-[minmax(0,20rem)_auto]')}>
			<p className='text-primary mb-1.5 font-medium'>{title}</p>
			<SelectMenu {...menu} className={actions ? 'sm:col-start-1' : undefined} />
			{description && <p className='text-secondary col-start-1 mt-1.5 text-xs leading-5'>{description}</p>}
			{actions && <div className='mt-3 flex flex-wrap items-center gap-3 sm:col-start-2 sm:row-start-2 sm:mt-0'>{actions}</div>}
		</div>
	)
}
