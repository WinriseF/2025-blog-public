'use client'

import { Ellipsis, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { MenuPopup, useMenu } from './menu'

type Action = { label: string; onSelect: () => void; icon?: LucideIcon; disabled?: boolean; title?: string }
type Props = { ariaLabel: string; disabled?: boolean; className?: string; actions: readonly Action[] }

export function ActionMenu({ ariaLabel, disabled, className, actions }: Props) {
	const menu = useMenu({ role: 'menu', items: actions, disabled, onChoose: i => actions[i].onSelect() })
	return (
		<div className='relative z-30'>
			<button
				{...menu.triggerProps}
				type='button'
				aria-label={ariaLabel}
				title={ariaLabel}
				className={cn(
					'focus-visible:ring-brand/20 flex size-10 items-center justify-center rounded-lg transition-colors duration-150 outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-55',
					className
				)}>
				<Ellipsis size={17} />
			</button>
			<MenuPopup menu={menu} ariaLabel={ariaLabel}>
				{menu.open &&
					actions.map(({ label, icon: Icon, title }, i) => (
						<button key={label} role='menuitem' title={title} {...menu.itemProps(i, 'min-h-8 gap-2 px-2 text-xs')}>
							{Icon && <Icon size={15} />}
							{label}
						</button>
					))}
			</MenuPopup>
		</div>
	)
}
