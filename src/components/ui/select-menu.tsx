'use client'

import type { ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { MenuPopup, useMenu } from './menu'

export type SelectMenuOption<Value extends string> = { value: Value; label: string }

type Props<Value extends string> = {
	ariaLabel: string
	label?: string
	leading?: ReactNode
	disabled?: boolean
	compact?: boolean
	className?: string
	value: Value
	options: readonly SelectMenuOption<Value>[]
	onChange: (value: Value) => void
}

export function SelectMenu<Value extends string>({ ariaLabel, label, leading, disabled, compact, className, value, options, onChange }: Props<Value>) {
	const selectedIndex = Math.max(
		0,
		options.findIndex(option => option.value === value)
	)
	const menu = useMenu({ role: 'listbox', items: options, disabled, selectedIndex, onChoose: i => onChange(options[i].value) })

	return (
		<div className={cn('relative z-30', className)}>
			<button
				{...menu.triggerProps}
				type='button'
				role='combobox'
				aria-label={ariaLabel}
				className={cn(
					'border-border bg-article hover:border-brand/45 focus-visible:border-brand/60 focus-visible:ring-brand/20 flex min-h-11 w-full items-center gap-2 rounded-lg border px-3 text-xs transition-colors duration-150 outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-55',
					compact && 'min-h-8 gap-1.5 rounded-md px-2'
				)}>
				{leading}
				{label && <span className='text-secondary'>{label}</span>}
				<span className={compact ? 'truncate font-medium' : 'text-primary font-semibold'} title={compact ? options[selectedIndex]?.label : undefined}>
					{options[selectedIndex]?.label}
				</span>
				<ChevronDown
					size={compact ? 14 : 16}
					className={cn('text-secondary ml-auto transition-transform duration-150', compact && 'shrink-0', menu.open && 'rotate-180')}
				/>
			</button>
			<MenuPopup menu={menu} ariaLabel={ariaLabel}>
				{menu.open &&
					options.map((option, i) => (
						<button
							key={option.value}
							role='option'
							aria-selected={i === selectedIndex}
							{...menu.itemProps(i, compact ? 'min-h-9 gap-1 px-2 text-xs aria-selected:text-brand' : 'min-h-11 gap-3 px-3 text-sm aria-selected:text-brand')}>
							<span className='flex size-5 shrink-0 items-center justify-center'>{i === selectedIndex && <Check size={15} strokeWidth={2.4} />}</span>
							{option.label}
						</button>
					))}
			</MenuPopup>
		</div>
	)
}
