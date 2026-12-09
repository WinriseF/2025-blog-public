'use client'

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import { cn } from '@/lib/utils'

interface DialogModalProps {
	open: boolean
	onClose: () => void
	children: ReactNode
	className?: string
	overlayClassName?: string
	ariaLabel?: string
	disableCloseOnOverlay?: boolean
	lockScroll?: boolean
	closeOnEsc?: boolean
}

export function DialogModal({ open, onClose, children, className, overlayClassName, ariaLabel, disableCloseOnOverlay = false, lockScroll = true, closeOnEsc = true }: DialogModalProps) {
	const [mounted, setMounted] = useState(false)
	const panel = useRef<HTMLDivElement>(null)

	useLayoutEffect(() => {
		if (!open || !ariaLabel) return
		const trigger = document.activeElement
		return () => {
			if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
		}
	}, [open, ariaLabel])

	useEffect(() => {
		setMounted(true)
	}, [])

	useEffect(() => {
		if (!lockScroll || !open) return
		const previous = document.body.style.overflow
		document.body.style.overflow = 'hidden'
		return () => {
			document.body.style.overflow = previous
		}
	}, [lockScroll, open])

	useEffect(() => {
		if (!open) return
		const handler = (event: KeyboardEvent) => {
			if (event.key === 'Tab' && ariaLabel && panel.current) {
				const items = Array.from(panel.current.querySelectorAll<HTMLElement>('button:enabled, input:enabled, select:enabled, textarea:enabled, a[href], [tabindex="0"]'))
					.filter(item => item.tabIndex >= 0 && item.getClientRects().length)
				const first = items[0], last = items.at(-1)
				const outside = !panel.current.contains(document.activeElement)
				if (outside || document.activeElement === (event.shiftKey ? first : last)) {
					event.preventDefault()
					const next = event.shiftKey ? last : first
					next?.focus()
				}
			}
			if (event.key === 'Escape' && closeOnEsc) {
				onClose()
			}
		}
		window.addEventListener('keydown', handler)
		return () => {
			window.removeEventListener('keydown', handler)
		}
	}, [ariaLabel, closeOnEsc, onClose, open])

	if (!mounted) return null

	return createPortal(
		<AnimatePresence>
			{open && (
				<motion.div
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					exit={{ opacity: 0 }}
					className={cn('fixed inset-0 z-50 flex items-center justify-center bg-card p-4 backdrop-blur-xl', overlayClassName)}
					onClick={disableCloseOnOverlay ? undefined : onClose}>
					<motion.div
						initial={{ opacity: 0, scale: 0.8, y: 20 }}
						animate={{ opacity: 1, scale: 1, y: 0 }}
						exit={{ opacity: 0, scale: 0.8, y: 20 }}
						ref={panel}
						role={ariaLabel ? 'dialog' : undefined}
						aria-modal={ariaLabel ? true : undefined}
						aria-label={ariaLabel}
						className={cn('static', className)}
						onClick={e => e.stopPropagation()}>
						{children}
					</motion.div>
				</motion.div>
			)}
		</AnimatePresence>,
		document.body
	)
}
