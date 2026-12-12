import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { cn } from '@/lib/utils'

type MenuConfig = {
	role: 'listbox' | 'menu'
	items: readonly { label: string; disabled?: boolean }[]
	selectedIndex?: number
	disabled?: boolean
	onChoose: (index: number) => void
}

function placement(trigger: HTMLButtonElement, role: MenuConfig['role'], count: number) {
	const rect = trigger.getBoundingClientRect()
	if (rect.bottom < 0 || rect.top > window.innerHeight) return null
	const below = window.innerHeight - rect.bottom - 16
	const above = rect.top - 16
	const rowHeight = role === 'menu' ? 32 : 44
	const upwards = below < Math.min(302, count * (rowHeight + 4) + 10) && above > below
	// The ruler rotates the trigger on phones. Keep its unrotated width for the list.
	const width = Math.min(Math.max(rect.width, role === 'menu' ? 152 : trigger.offsetWidth), window.innerWidth - 16)
	const left = Math.max(8, Math.min(role === 'menu' ? rect.right - width : rect.left, window.innerWidth - width - 8))
	return {
		left,
		minWidth: width,
		maxWidth: role === 'menu' ? width : window.innerWidth - left - 8,
		...(upwards ? { bottom: window.innerHeight - rect.top + 8 } : { top: rect.bottom + 8 }),
		transformOrigin: upwards ? 'bottom' : 'top',
		maxHeight: Math.max(0, Math.min(302, upwards ? above : below))
	}
}

export function useMenu({ role, items, disabled, selectedIndex, onChoose }: MenuConfig) {
	const id = useId()
	const trigger = useRef<HTMLButtonElement>(null)
	const list = useRef<HTMLDivElement>(null)
	const [position, setPosition] = useState<ReturnType<typeof placement>>(null)
	const [index, setIndex] = useState(0)
	const enabled = items.flatMap((item, i) => (item.disabled ? [] : [i]))
	const unavailable = disabled || !enabled.length
	const open = !!position && !unavailable
	const cursor = Math.max(0, enabled.indexOf(index))
	const active = enabled[cursor]
	const activeId = open ? id + '-' + active : undefined

	function show(start = selectedIndex ?? enabled[0]) {
		if (unavailable || !trigger.current) return
		setIndex(start)
		setPosition(placement(trigger.current, role, items.length))
	}

	function close() {
		setPosition(null)
	}

	function choose(i: number) {
		if (!open || !enabled.includes(i)) return
		close()
		trigger.current?.focus({ preventScroll: true })
		onChoose(i)
	}

	useEffect(() => {
		if (unavailable) close()
		if (!open) return
		const outside = (event: PointerEvent) => {
			if (event.target instanceof Node && !trigger.current?.contains(event.target) && !list.current?.contains(event.target)) close()
		}
		// A scroll event queued before opening can arrive after the click.
		const anchor = trigger.current?.getBoundingClientRect()
		const scroll = (event: Event) => {
			const button = trigger.current
			if (!button || !(event.target instanceof Node) || !event.target.contains(button)) return
			if (role === 'menu') return setPosition(placement(button, role, items.length))
			const rect = button.getBoundingClientRect()
			if (rect.top !== anchor?.top || rect.left !== anchor?.left) close()
		}
		document.addEventListener('pointerdown', outside)
		document.addEventListener('scroll', scroll, true)
		window.addEventListener('resize', close)
		return () => {
			document.removeEventListener('pointerdown', outside)
			document.removeEventListener('scroll', scroll, true)
			window.removeEventListener('resize', close)
		}
	}, [open, unavailable, role, items.length])

	useLayoutEffect(() => {
		if (!open) return
		const target = role === 'menu' ? list : trigger
		target.current?.focus({ preventScroll: true })
	}, [open, role])

	useLayoutEffect(() => {
		const panel = list.current
		const item = panel?.children[active]
		if (!open || !panel || !(item instanceof HTMLElement)) return
		if (item.offsetTop < panel.scrollTop) panel.scrollTop = item.offsetTop
		else if (item.offsetTop + item.offsetHeight > panel.scrollTop + panel.clientHeight)
			panel.scrollTop = item.offsetTop + item.offsetHeight - panel.clientHeight
	}, [open, active, position])

	function onKeyDown(event: KeyboardEvent<HTMLElement>) {
		if (unavailable) return
		const key = event.key
		if (key === 'ArrowDown' || key === 'ArrowUp') {
			const step = key === 'ArrowDown' ? 1 : -1
			if (!open) show(step === -1 && role === 'menu' ? enabled.at(-1) : undefined)
			else setIndex(enabled[(cursor + step + enabled.length) % enabled.length])
		} else if (open && (key === 'Home' || key === 'End')) {
			setIndex(enabled[key === 'Home' ? 0 : enabled.length - 1])
		} else if (key === 'Enter' || key === ' ') {
			if (open) choose(active)
			else show()
		} else if (open && (key === 'Escape' || key === 'Tab')) {
			close()
			trigger.current?.focus({ preventScroll: true })
			if (key === 'Tab') return
		} else return
		event.preventDefault()
	}

	return {
		open,
		triggerProps: {
			ref: trigger,
			disabled: unavailable,
			'aria-haspopup': role,
			'aria-expanded': open,
			'aria-controls': open ? id : undefined,
			'aria-activedescendant': role === 'listbox' ? activeId : undefined,
			onClick: () => (open ? close() : show()),
			onKeyDown
		},
		listProps: {
			ref: list,
			id,
			role,
			style: position ?? undefined,
			...(role === 'menu' && { tabIndex: -1, 'aria-activedescendant': activeId, onKeyDown })
		},
		itemProps: (i: number, className: string) => ({
			type: 'button' as const,
			id: id + '-' + i,
			tabIndex: -1,
			disabled: items[i].disabled,
			onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
			onMouseEnter: () => {
				if (!items[i].disabled) setIndex(i)
			},
			onClick: () => choose(i),
			className: cn(
				'flex w-full items-center rounded-md text-left font-medium wrap-anywhere transition-colors duration-150 outline-none disabled:opacity-40',
				active === i ? 'bg-brand/10 text-primary' : 'text-secondary',
				className
			)
		})
	}
}

type PopupProps = { menu: ReturnType<typeof useMenu>; ariaLabel: string; children: ReactNode }

export function MenuPopup({ menu, ariaLabel, children }: PopupProps) {
	const reduce = useReducedMotion()
	if (typeof document === 'undefined') return null
	return createPortal(
		<AnimatePresence>
			{menu.open && (
				<motion.div
					{...menu.listProps}
					aria-label={ariaLabel}
					initial={reduce ? false : { opacity: 0, y: -4, scale: 0.98 }}
					animate={{ opacity: 1, y: 0, scale: 1 }}
					exit={{ opacity: 0, y: reduce ? 0 : -2, scale: reduce ? 1 : 0.99, pointerEvents: 'none' }}
					transition={{ duration: reduce ? 0 : 0.16 }}
					className='border-border bg-bg from-article to-article fixed z-[100] grid w-max gap-1 overflow-y-auto overscroll-contain rounded-lg border bg-linear-to-b p-1.5 shadow-xl outline-none'>
					{children}
				</motion.div>
			)}
		</AnimatePresence>,
		document.fullscreenElement || document.body
	)
}
