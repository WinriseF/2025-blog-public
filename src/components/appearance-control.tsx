'use client'

import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { NavMark } from './nav-mark'
import { AppearanceSettings } from '@/components/appearance-settings'

type AppearanceControlProps = {
	className?: string
	onMouseEnter?: () => void
	onFocus?: () => void
}

export function AppearanceControl({ className, onMouseEnter, onFocus }: AppearanceControlProps) {
	const [open, setOpen] = useState(false)
	const triggerRef = useRef<HTMLButtonElement>(null)
	const panelRef = useRef<HTMLElement>(null)
	const panelId = useId()

	useLayoutEffect(() => {
		const trigger = triggerRef.current
		const panel = panelRef.current
		if (!open || !trigger || !panel) return

		const position = () => {
			const { right, bottom } = trigger.getBoundingClientRect()
			const { offsetWidth, offsetHeight } = panel
			panel.style.left = Math.max(12, Math.min(right - offsetWidth, window.innerWidth - offsetWidth - 12)) + 'px'
			panel.style.top = Math.max(12, Math.min(bottom + 8, window.innerHeight - offsetHeight - 12)) + 'px'
		}
		const closeOnOutsideClick = (event: PointerEvent) => {
			const target = event.target as Node
			if (!trigger.contains(target) && !panel.contains(target)) setOpen(false)
		}
		const closeOnEscape = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return
			setOpen(false)
			trigger.focus()
		}

		position()
		window.addEventListener('resize', position)
		document.addEventListener('pointerdown', closeOnOutsideClick)
		document.addEventListener('keydown', closeOnEscape)
		return () => {
			window.removeEventListener('resize', position)
			document.removeEventListener('pointerdown', closeOnOutsideClick)
			document.removeEventListener('keydown', closeOnEscape)
		}
	}, [open])

	return (
		<>
			<button
				ref={triggerRef}
				type='button'
				data-click-effect='off'
				aria-label='外观设置'
				aria-haspopup='dialog'
				aria-expanded={open}
				aria-controls={open ? panelId : undefined}
				onClick={() => setOpen(current => !current)}
				onMouseEnter={onMouseEnter}
				onFocus={onFocus}
				className={className}>
				<NavMark name='appearance' />
			</button>

			{open &&
				createPortal(
					<section
						id={panelId}
						ref={panelRef}
						role='dialog'
						aria-label='外观设置'
						data-click-effect='off'
						className='bg-card fixed z-[80] max-h-[calc(100dvh-24px)] w-[260px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-[20px] border p-4 shadow-xl backdrop-blur-xl'>
						<AppearanceSettings />
					</section>,
					document.body
				)}
		</>
	)
}
