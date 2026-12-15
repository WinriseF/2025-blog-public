'use client'

import Card from '@/components/card'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { homePosition } from '@/lib/home-position'
import { CARD_SPACING } from '@/consts'
import { NavMark, type NavMarkName } from '@/components/nav-mark'
import navMarkStyles from '@/components/nav-mark.module.css'
import { usePathname } from 'next/navigation'
import clsx from 'clsx'
import { cn } from '@/lib/utils'
import { getAssetUrl } from '@/lib/asset-url'
import { useSize } from '@/hooks/use-size'
import siteContent from '@/config/site-content.json'
import cardStyles from '@/config/card-styles.json'
import { OptimizedImage } from '@/components/optimized-image'
import { useTimeTheme } from '@/components/time-theme-provider'
import { AppearanceControl } from '@/components/appearance-control'

const list = [
	{
		icon: 'articles',
		label: '近期文章',
		href: '/blog'
	},
	{
		icon: 'projects',
		label: '我的项目',
		href: '/projects'
	},
	{
		icon: 'about',
		label: '关于网站',
		href: '/about'
	},
	{
		icon: 'news',
		label: '新闻趋势',
		href: '/news'
	},
	{
		icon: 'blogs',
		label: '优秀博客',
		href: '/bloggers'
	}
] satisfies { icon: NavMarkName; label: string; href: string }[]

const extraSize = 8
const appearanceItem = { type: 'appearance' as const, label: '外观设置' }
const compactItems = [...list, appearanceItem]
const avatarSize = 40
const iconSize = 28
const cardPadding = 24
const longPressDuration = 450

function getExpandedWidth(gap: number) {
	return cardPadding + avatarSize + gap + compactItems.length * iconSize + (compactItems.length - 1) * gap + extraSize * 2
}

export default function NavCard() {
	const pathname = usePathname()
	// Navigation persists across routes. Changing its animation name would replay the entrance.
	const [homeEntry] = useState(pathname === '/')
	const maxSM = useSize(state => state.maxSM)
	const maxXS = useSize(state => state.maxXS)
	const { transitioning } = useTimeTheme()
	const [isExpanded, setIsExpanded] = useState(false)
	const navRef = useRef<HTMLDivElement>(null)
	const pointerInsideRef = useRef(false)
	const focusWithinRef = useRef(false)
	const touchExpandedRef = useRef(false)
	const lastPointerTypeRef = useRef<string | null>(null)
	const longPressTimerRef = useRef<number | null>(null)
	const longPressStartRef = useRef<{ x: number; y: number } | null>(null)
	const longPressTriggeredRef = useRef(false)
	const mousePositionRef = useRef<{ x: number; y: number } | null>(null)

	const form = pathname === '/' && !maxSM ? 'full' : 'icons'
	const compactIconNav = form === 'icons'
	const items = compactIconNav ? compactItems : list
	const iconGap = maxSM ? (maxXS ? 8 : 12) : 24
	const iconGapClass = maxSM ? (maxXS ? 'gap-2' : 'gap-3') : 'gap-6'
	const isCurrentPath = (href: string) => pathname === href || pathname.startsWith(`${href}/`)
	const activeIndex = list.findIndex(item => isCurrentPath(item.href))
	const [hoveredIndex, setHoveredIndex] = useState(Math.max(activeIndex, form === 'icons' ? -1 : 0))
	const siteTitle = siteContent.meta.title
	const styles = cardStyles.navCard
	const hiCardStyles = cardStyles.hiCard

	const itemHeight = form === 'full' ? 52 : 28

	const size = compactIconNav ? { width: isExpanded ? getExpandedWidth(iconGap) : 64, height: 64 } : styles
	const position = compactIconNav
		? { left: 24, top: 16 }
		: homePosition(styles, -hiCardStyles.width / 2 - styles.width - CARD_SPACING, hiCardStyles.height / 2 - styles.height)

	const clearLongPress = useCallback(() => {
		if (longPressTimerRef.current !== null) {
			window.clearTimeout(longPressTimerRef.current)
			longPressTimerRef.current = null
		}
		longPressStartRef.current = null
	}, [])

	const updateExpanded = useCallback(() => {
		setIsExpanded(pointerInsideRef.current || focusWithinRef.current || touchExpandedRef.current)
	}, [])

	const closeNavigation = useCallback(() => {
		pointerInsideRef.current = false
		focusWithinRef.current = false
		touchExpandedRef.current = false
		setIsExpanded(false)
		clearLongPress()
	}, [clearLongPress])

	useEffect(() => {
		setHoveredIndex(Math.max(activeIndex, form === 'icons' ? -1 : 0))
	}, [activeIndex, form])

	useEffect(() => {
		closeNavigation()
	}, [closeNavigation, compactIconNav, pathname])

	useEffect(() => {
		if (!compactIconNav || !isExpanded || !touchExpandedRef.current) return

		const handleOutsidePointerDown = (event: PointerEvent) => {
			if (!navRef.current?.contains(event.target as Node)) closeNavigation()
		}

		document.addEventListener('pointerdown', handleOutsidePointerDown)
		return () => document.removeEventListener('pointerdown', handleOutsidePointerDown)
	}, [closeNavigation, compactIconNav, isExpanded])

	useEffect(() => clearLongPress, [clearLongPress])

	useEffect(() => {
		if (transitioning || !compactIconNav || !mousePositionRef.current || !navRef.current) return

		const { x, y } = mousePositionRef.current
		const bounds = navRef.current.getBoundingClientRect()
		pointerInsideRef.current = x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom
		updateExpanded()
	}, [compactIconNav, transitioning, updateExpanded])

	const rememberMousePosition = (event: React.PointerEvent<HTMLDivElement>) => {
		if (event.pointerType === 'mouse') mousePositionRef.current = { x: event.clientX, y: event.clientY }
	}

	const handlePointerEnter = (event: React.PointerEvent<HTMLDivElement>) => {
		if (!compactIconNav || event.pointerType !== 'mouse') return
		rememberMousePosition(event)
		pointerInsideRef.current = true
		updateExpanded()
	}

	const handlePointerLeave = (event: React.PointerEvent<HTMLDivElement>) => {
		if (!compactIconNav || event.pointerType !== 'mouse') return
		rememberMousePosition(event)
		if (transitioning || document.documentElement.classList.contains('time-theme-transitioning')) return
		pointerInsideRef.current = false
		updateExpanded()
	}

	const handleFocusCapture = (event: React.FocusEvent<HTMLDivElement>) => {
		if (!compactIconNav || !(event.target as HTMLElement).matches(':focus-visible')) return
		focusWithinRef.current = true
		updateExpanded()
	}

	const handleBlurCapture = (event: React.FocusEvent<HTMLDivElement>) => {
		if (!compactIconNav || event.currentTarget.contains(event.relatedTarget as Node | null)) return
		focusWithinRef.current = false
		updateExpanded()
	}

	const handleAvatarPointerDown = (event: React.PointerEvent<HTMLAnchorElement>) => {
		lastPointerTypeRef.current = event.pointerType
		longPressTriggeredRef.current = false
		if (!compactIconNav || event.pointerType === 'mouse') return

		longPressStartRef.current = { x: event.clientX, y: event.clientY }
		longPressTimerRef.current = window.setTimeout(() => {
			longPressTimerRef.current = null
			longPressTriggeredRef.current = true
			touchExpandedRef.current = true
			setIsExpanded(true)
		}, longPressDuration)
	}

	const handleAvatarPointerMove = (event: React.PointerEvent<HTMLAnchorElement>) => {
		const start = longPressStartRef.current
		if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 8) return
		clearLongPress()
	}

	const handleAvatarClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
		if (!compactIconNav || (lastPointerTypeRef.current !== 'touch' && lastPointerTypeRef.current !== 'pen')) return
		if (longPressTriggeredRef.current) {
			event.preventDefault()
			longPressTriggeredRef.current = false
			return
		}
		if (touchExpandedRef.current) return

		event.preventDefault()
		touchExpandedRef.current = true
		setIsExpanded(true)
	}

	return (
			<Card
				key={maxSM ? 'mobile' : 'desktop'}
				order={homeEntry ? styles.order : styles.order - 1}
				width={size.width}
				height={size.height}
				position={position}
				className={clsx(
					'overflow-hidden motion-safe:transition-[left,top] motion-safe:duration-300 max-sm:top-4! max-sm:p-3',
					!homeEntry && 'nav-enter',
					compactIconNav ? 'p-3' : 'max-sm:size-16!',
					pathname === '/pictures' ? 'max-sm:left-4!' : 'max-sm:left-1/2! max-sm:-translate-x-1/2'
				)}>
				<div
					ref={navRef}
					onPointerEnter={handlePointerEnter}
					onPointerLeave={handlePointerLeave}
					onPointerMove={rememberMousePosition}
					onFocusCapture={handleFocusCapture}
					onBlurCapture={handleBlurCapture}
					className={cn(form === 'icons' ? '-m-3 flex items-center p-3' : 'max-sm:[&>:not(a)]:hidden max-sm:[&_span]:hidden', form === 'icons' && iconGapClass)}>
					<Link
						className={cn('flex items-center gap-3', compactIconNav && 'shrink-0 select-none')}
						href='/'
						aria-expanded={compactIconNav ? isExpanded : undefined}
						aria-controls={compactIconNav ? 'compact-site-navigation' : undefined}
						onPointerDown={handleAvatarPointerDown}
						onPointerMove={handleAvatarPointerMove}
						onPointerUp={clearLongPress}
						onPointerCancel={clearLongPress}
						onPointerLeave={event => event.pointerType !== 'mouse' && clearLongPress()}
						onContextMenu={event => {
							if (compactIconNav && lastPointerTypeRef.current !== 'mouse') event.preventDefault()
						}}
						onClick={handleAvatarClick}>
						<OptimizedImage
							src={getAssetUrl('/images/avatar.png')}
							alt='avatar'
							width={40}
							height={40}
							style={{ boxShadow: ' 0 12px 20px -5px #E2D9CE' }}
							className='shrink-0 rounded-full'
						/>
						{form === 'full' && <span className='font-averia mt-1 text-2xl leading-none font-medium'>{siteTitle}</span>}
						{form === 'full' && <span className='text-brand mt-2 text-xs font-medium'>(开发中)</span>}
					</Link>

					{(form === 'full' || form === 'icons') && (
						<>
							{form !== 'icons' && <div className='text-secondary mt-6 text-sm uppercase'>General</div>}

							<div
								id='compact-site-navigation'
								aria-hidden={compactIconNav && !isExpanded}
								inert={compactIconNav && !isExpanded}
								className={cn('relative mt-2 shrink-0 space-y-2', form === 'icons' && 'mt-0 flex items-center space-y-0', form === 'icons' && iconGapClass)}>
								<motion.div
									className='absolute top-0 left-0 max-w-[230px] rounded-full border'
									initial={false}
									animate={
										form === 'icons'
											? {
													x: Math.max(hoveredIndex, 0) * (itemHeight + iconGap) - extraSize,
													y: -extraSize,
													width: itemHeight + extraSize * 2,
													height: itemHeight + extraSize * 2,
													opacity: hoveredIndex >= 0 ? 1 : 0
												}
											: { x: 0, y: hoveredIndex * (itemHeight + 8), width: '100%', height: itemHeight, opacity: 1 }
									}
									transition={{
										type: 'spring',
										stiffness: 400,
										damping: 30
									}}
									style={{ backgroundImage: 'linear-gradient(to right bottom, var(--color-border) 60%, var(--color-card) 100%)' }}
								/>

								{items.map((item, index) =>
									'type' in item ? (
										<AppearanceControl
											key={item.type}
											onMouseEnter={() => setHoveredIndex(index)}
											onFocus={() => setHoveredIndex(index)}
											className={cn(
												navMarkStyles.item,
												'text-secondary text-md relative z-10 flex h-7 w-7 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-brand/50',
												hoveredIndex === index && 'text-brand'
											)}
										/>
									) : (
										<Link
											key={item.href}
											href={item.href}
											aria-current={isCurrentPath(item.href) ? 'page' : undefined}
											className={cn(navMarkStyles.item, 'text-secondary text-md relative z-10 flex items-center gap-3 rounded-full px-5 py-3', hoveredIndex === index && 'text-brand', form === 'icons' && 'p-0')}
											onMouseEnter={() => setHoveredIndex(index)}
											onFocus={() => setHoveredIndex(index)}>
											<div className='flex h-7 w-7 items-center justify-center'>
												<NavMark name={item.icon} />
											</div>
											{form !== 'icons' && <span className={clsx(index === hoveredIndex && 'text-primary font-medium')}>{item.label}</span>}
										</Link>
									)
								)}
							</div>
						</>
					)}
				</div>
			</Card>
		)
}
