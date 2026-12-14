'use client'

import { ANIMATION_DELAY } from '@/consts'
import { motion, useMotionValue, useReducedMotion, useSpring } from 'motion/react'
import { cn } from '@/lib/utils'
import { useCallback, useEffect, useRef } from 'react'
import { useSize } from '@/hooks/use-size'

const CARD_TILT_DEGREES = 7
const CARD_PRESS_TILT_DEGREES = 10

const cardTiltSpring = {
	stiffness: 260,
	damping: 24,
	mass: 0.7
}

interface Props {
	className?: string
	order: number
	width: number
	height?: number
	position: { left: number | string; top: number | string }
	children: React.ReactNode
}

export default function Card({ children, order, width, height, position, className }: Props) {
	const maxSM = useSize(state => state.maxSM)
	const init = useSize(state => state.init)
	const shouldReduceMotion = useReducedMotion()
	const hoveringRef = useRef(false)
	const movingRef = useRef(new Set<string>())
	const willChange = useMotionValue('auto')
	const pressingRef = useRef(false)
	const rectRef = useRef<DOMRect | null>(null)
	const frameRef = useRef<number | null>(null)
	const pointerRef = useRef<{ clientX: number; clientY: number } | null>(null)
	const rotateXValue = useMotionValue(0)
	const rotateYValue = useMotionValue(0)
	const rotateX = useSpring(rotateXValue, cardTiltSpring)
	const rotateY = useSpring(rotateYValue, cardTiltSpring)
	const updatePromotion = useCallback(() => {
		willChange.set(hoveringRef.current || movingRef.current.size ? 'transform' : 'auto')
	}, [willChange])

	useEffect(() => {
		const subscriptions = [rotateX, rotateY].map((value, index) =>
			value.on('change', angle => {
				// Spring-backed values settle exactly at zero after pointer leave.
				if (angle !== 0) movingRef.current.add(`tilt-${index}`)
				else movingRef.current.delete(`tilt-${index}`)
				updatePromotion()
			})
		)
		return () => subscriptions.forEach(unsubscribe => unsubscribe())
	}, [rotateX, rotateY, updatePromotion])

	useEffect(() => {
		return () => {
			if (frameRef.current !== null) {
				cancelAnimationFrame(frameRef.current)
			}
		}
	}, [])

	const resetTilt = useCallback(() => {
		hoveringRef.current = false
		pressingRef.current = false
		rectRef.current = null
		pointerRef.current = null
		if (frameRef.current !== null) {
			cancelAnimationFrame(frameRef.current)
			frameRef.current = null
		}
		rotateXValue.set(0)
		rotateYValue.set(0)
		updatePromotion()
	}, [rotateXValue, rotateYValue, updatePromotion])

	const applyTilt = useCallback(() => {
		frameRef.current = null

		const rect = rectRef.current
		const pointer = pointerRef.current
		if (!rect || !pointer || !rect.width || !rect.height) return

		const xProgress = Math.min(Math.max((pointer.clientX - rect.left) / rect.width, 0), 1)
		const yProgress = Math.min(Math.max((pointer.clientY - rect.top) / rect.height, 0), 1)
		const xOffset = xProgress * 2 - 1
		const yOffset = yProgress * 2 - 1
		const tilt = pressingRef.current ? CARD_PRESS_TILT_DEGREES : CARD_TILT_DEGREES

		rotateXValue.set(-yOffset * tilt)
		rotateYValue.set(xOffset * tilt)
	}, [rotateXValue, rotateYValue])

	const scheduleTilt = useCallback(
		(event: React.PointerEvent<HTMLDivElement>, shouldReadRect = false) => {
			if (shouldReduceMotion || event.pointerType === 'touch' || (maxSM && init)) return
			hoveringRef.current = true
			updatePromotion()

			if (shouldReadRect || !rectRef.current) {
				rectRef.current = event.currentTarget.getBoundingClientRect()
			}

			pointerRef.current = {
				clientX: event.clientX,
				clientY: event.clientY
			}

			if (frameRef.current === null) {
				frameRef.current = requestAnimationFrame(applyTilt)
			}
		},
		[applyTilt, init, maxSM, shouldReduceMotion, updatePromotion]
	)

	const handlePointerDown = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			pressingRef.current = true
			scheduleTilt(event, true)
		},
		[scheduleTilt]
	)

	const handlePointerEnter = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			scheduleTilt(event, true)
		},
		[scheduleTilt]
	)

	const handlePointerUp = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			pressingRef.current = false
			scheduleTilt(event)
		},
		[scheduleTilt]
	)

	return (
		<motion.div
			tabIndex={-1}
			className={cn('card card-enter max-sm:max-w-[calc(100vw-1.5rem)]', className)}
			onAnimationStart={() => {
				movingRef.current.add('layout')
				updatePromotion()
			}}
			onAnimationComplete={() => {
				movingRef.current.delete('layout')
				updatePromotion()
			}}
			initial={false}
			animate={{ width, height }}
			whileHover={shouldReduceMotion ? undefined : { scale: 1.035 }}
			whileTap={shouldReduceMotion ? undefined : { scale: 0.985 }}
			onPointerEnter={handlePointerEnter}
			onPointerMove={scheduleTilt}
			onPointerDown={handlePointerDown}
			onPointerUp={handlePointerUp}
			onPointerCancel={resetTilt}
			onPointerLeave={resetTilt}
			style={{
				...position,
				animationDelay: `${(order - 1) * ANIMATION_DELAY}s`,
				rotateX: shouldReduceMotion ? 0 : rotateX,
				rotateY: shouldReduceMotion ? 0 : rotateY,
				transformPerspective: 900,
				transformStyle: 'preserve-3d',
				willChange
			}}>
			{children}
		</motion.div>
	)
}
