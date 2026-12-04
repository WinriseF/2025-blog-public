'use client'

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, type LucideIcon } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { cn } from '@/lib/utils'

export type SelectMenuOption<Value extends string> = {
	value: Value
	label: string
}

type MenuAction = { label: string; onSelect: () => void; icon?: LucideIcon; disabled?: boolean; title?: string }
type MenuProps = {
	ariaLabel: string
	label?: string
	leading?: ReactNode
	disabled?: boolean
	className?: string
}
type SelectMenuProps<Value extends string> = MenuProps & (
	| { value: Value; options: readonly SelectMenuOption<Value>[]; onChange: (value: Value) => void }
	| { actions: readonly MenuAction[]; triggerClassName?: string }
)

export function SelectMenu<Value extends string>(props: SelectMenuProps<Value>) {
	const { ariaLabel, label, leading, disabled = false, className } = props
	const commands = 'actions' in props
	const options = commands ? props.actions : props.options
	const listboxId = useId()
	const rootRef = useRef<HTMLDivElement | null>(null)
	const triggerRef = useRef<HTMLButtonElement | null>(null)
	const menuRef = useRef<HTMLDivElement | null>(null)
	const [menuStyle, setMenuStyle] = useState<CSSProperties>({})
	const [listHeight, setListHeight] = useState(288)
	const shouldReduceMotion = useReducedMotion()
	const selectedIndex = commands ? 0 : Math.max(0, props.options.findIndex(option => option.value === props.value))
	const [open, setOpen] = useState(false)
	const [activeIndex, setActiveIndex] = useState(selectedIndex)

	const positionMenu = useCallback(() => {
		if (!triggerRef.current) return
		const rect = triggerRef.current.getBoundingClientRect()
		if (rect.bottom < 0 || rect.top > window.innerHeight) {
			setOpen(false)
			return
		}
		const below = Math.max(0, window.innerHeight - rect.bottom - 16)
		const above = Math.max(0, rect.top - 16)
		const upwards = below < Math.min(302, options.length * 48 + 10) && above > below
		const width = Math.min(Math.max(rect.width, commands ? 152 : triggerRef.current.offsetWidth), window.innerWidth - 16)
		setMenuStyle({
			width,
			left: Math.max(8, Math.min(commands ? rect.right - width : rect.left, window.innerWidth - width - 8)),
			...(upwards ? { bottom: window.innerHeight - rect.top + 8 } : { top: rect.bottom + 8 }),
			transformOrigin: upwards ? 'bottom' : 'top'
		})
		setListHeight(Math.max(0, Math.min(288, (upwards ? above : below) - 14)))
	}, [commands, options.length])

	useEffect(() => {
		if (!open) return
		if (commands) menuRef.current?.focus({ preventScroll: true })
		const handlePointerDown = (event: PointerEvent) => {
			if (!rootRef.current?.contains(event.target as Node) && !menuRef.current?.contains(event.target as Node)) setOpen(false)
		}
		const close = () => setOpen(false)
		const handleScroll = (event: Event) => {
			if (event.target instanceof Node && event.target.contains(triggerRef.current)) {
				if (commands) positionMenu()
				else close()
			}
		}
		document.addEventListener('pointerdown', handlePointerDown)
		document.addEventListener('scroll', handleScroll, true)
		window.addEventListener('resize', close)
		return () => {
			document.removeEventListener('pointerdown', handlePointerDown)
			document.removeEventListener('scroll', handleScroll, true)
			window.removeEventListener('resize', close)
		}
	}, [open, commands, positionMenu])

	useEffect(() => { if (disabled) setOpen(false) }, [disabled])
	useEffect(() => {
		if (!open) return
		const item = document.getElementById(`${listboxId}-option-${activeIndex}`)
		const list = item?.parentElement
		if (!item || !list) return
		const rect = item.getBoundingClientRect(), bounds = list.getBoundingClientRect()
		if (rect.top < bounds.top) list.scrollTop += rect.top - bounds.top
		else if (rect.bottom > bounds.bottom) list.scrollTop += rect.bottom - bounds.bottom
	}, [open, activeIndex, listboxId])

	const openMenu = () => {
		if (disabled) return
		positionMenu()
		setActiveIndex(selectedIndex)
		setOpen(true)
	}

	const choose = (index: number) => {
		const option = options[index]
		if (!option || ('disabled' in option && option.disabled)) return
		setOpen(false)
		if ('onSelect' in option) {
			triggerRef.current?.focus({ preventScroll: true })
			option.onSelect()
		} else if (!commands) {
			props.onChange(option.value)
			requestAnimationFrame(() => triggerRef.current?.focus())
		}
	}

	const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		if (disabled) return

		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault()
			if (!open) {
				openMenu()
				return
			}
			const direction = event.key === 'ArrowDown' ? 1 : -1
			setActiveIndex(current => (current + direction + options.length) % options.length)
			return
		}

		if (open && (event.key === 'Home' || event.key === 'End')) {
			event.preventDefault()
			setActiveIndex(event.key === 'Home' ? 0 : options.length - 1)
			return
		}

		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault()
			if (open) choose(activeIndex)
			else openMenu()
			return
		}

		if (open && event.key === 'Escape') {
			event.preventDefault()
			setOpen(false)
			triggerRef.current?.focus()
			return
		}

		if (open && event.key === 'Tab') {
			if (commands) triggerRef.current?.focus()
			setOpen(false)
		}
	}

	return (
		<div ref={rootRef} className={cn('relative z-30', className)}>
			<button
				ref={triggerRef}
				type='button'
				role={commands ? undefined : 'combobox'}
				aria-label={ariaLabel}
				title={commands && !label ? ariaLabel : undefined}
				aria-haspopup={commands ? 'menu' : 'listbox'}
				aria-controls={listboxId}
				aria-expanded={open}
				aria-activedescendant={!commands && open ? `${listboxId}-option-${activeIndex}` : undefined}
				disabled={disabled}
				onClick={() => (open ? setOpen(false) : openMenu())}
				onKeyDown={handleKeyDown}
				className={cn('flex min-h-11 w-full items-center gap-2 rounded-lg border border-border bg-article px-3 text-xs outline-none transition-colors duration-150 hover:border-brand/45 focus-visible:border-brand/60 focus-visible:ring-2 focus-visible:ring-brand/20 disabled:cursor-not-allowed disabled:opacity-55', commands && props.triggerClassName)}>
				{leading}
				{!commands && label && <span className='text-secondary'>{label}</span>}
				{commands ? label : <span className='font-semibold text-primary'>{options[selectedIndex]?.label}</span>}
				{(!commands || label) && <ChevronDown size={commands ? 12 : 16} className={cn('ml-auto transition-transform duration-150', !commands && 'text-secondary', open && 'rotate-180')} />}
			</button>

			{typeof document !== 'undefined' && createPortal(<AnimatePresence>
				{open && (
					<motion.div
						ref={menuRef}
						id={commands ? listboxId : undefined}
						role={commands ? 'menu' : undefined}
						aria-label={commands ? ariaLabel : undefined}
						tabIndex={commands ? -1 : undefined}
						aria-activedescendant={commands ? `${listboxId}-option-${activeIndex}` : undefined}
						onKeyDown={commands ? handleKeyDown : undefined}
						style={menuStyle}
						initial={shouldReduceMotion ? false : { opacity: 0, y: -4, scale: 0.98 }}
						animate={{ opacity: 1, y: 0, scale: 1 }}
						exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -2, scale: 0.99 }}
						transition={{ duration: shouldReduceMotion ? 0 : 0.16 }}
						className='fixed z-[100] overflow-hidden rounded-lg border border-border bg-article p-1.5 shadow-[0_18px_50px_-24px_var(--color-primary)]'>
						<div id={commands ? undefined : listboxId} role={commands ? undefined : 'listbox'} aria-label={commands ? undefined : ariaLabel} style={{ maxHeight: listHeight }} className='grid gap-1 overflow-y-auto overscroll-contain'>
							{options.map((option, index) => {
								const selectedOption = !commands && 'value' in option && option.value === props.value
								const Icon = 'icon' in option ? option.icon : undefined
								const active = index === activeIndex

								return (
									<button
										key={'value' in option ? option.value : option.label}
										id={`${listboxId}-option-${index}`}
										type='button'
										role={commands ? 'menuitem' : 'option'}
										disabled={'disabled' in option && option.disabled}
										title={'title' in option ? option.title : undefined}
										tabIndex={-1}
										aria-selected={commands ? undefined : selectedOption}
										onMouseDown={event => event.preventDefault()}
										onMouseEnter={() => setActiveIndex(index)}
										onClick={() => choose(index)}
										className={cn(
											'flex min-h-11 w-full items-center gap-3 whitespace-nowrap rounded-md px-3 text-left text-sm font-medium outline-none transition-colors duration-150',
											commands && 'min-h-8 gap-2 px-2 text-xs disabled:opacity-40',
											active ? 'bg-brand/10 text-primary' : 'text-secondary',
											selectedOption && 'text-brand'
										)}>
										{commands ? Icon && <Icon size={15} /> : <span className='flex size-5 shrink-0 items-center justify-center'>{selectedOption && <Check size={15} strokeWidth={2.4} />}</span>}
										{option.label}
									</button>
								)
							})}
						</div>
					</motion.div>
				)}
			</AnimatePresence>, document.fullscreenElement || document.body)}
		</div>
	)
}
