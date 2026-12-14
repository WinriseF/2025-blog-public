'use client'

import { createContext, Suspense, useCallback, useContext, useLayoutEffect, useOptimistic, useState, type ReactNode } from 'react'
import { preload } from 'react-dom'
import { usePathname, useSearchParams } from 'next/navigation'
import { routeTransitionEvent } from '@/lib/route-transition'
import { PlanetSequence } from './planet-sequence'

const LoadingContext = createContext<(() => () => void) | null>(null)

// A whole-page fallback holds the same indicator across a router commit.
export function RouteLoading() {
	const register = useContext(LoadingContext)
	useLayoutEffect(() => register?.(), [register])
	return null
}

function NavigationListener({ onNavigate }: { onNavigate: (pending: boolean) => void }) {
	const pathname = usePathname()
	const search = useSearchParams()
	useLayoutEffect(() => {
		const start = (event: Event) => {
			const target = new URL((event as CustomEvent<string>).detail, location.href)
			const changingPage = target.pathname !== pathname || target.searchParams.toString() !== search.toString()
			const navigating = target.origin === location.origin && changingPage
			if (navigating) {
				preload('/images/transitions/planets.webp', { as: 'image', fetchPriority: 'low' })
				preload('/images/transitions/sdo-sun.webp', { as: 'image', fetchPriority: 'low' })
			}
			onNavigate(navigating)
		}
		window.addEventListener(routeTransitionEvent, start)
		return () => window.removeEventListener(routeTransitionEvent, start)
	}, [pathname, search, onNavigate])
	return null
}

export function RouteTransition({ children }: { children: ReactNode }) {
	// Next dispatches the start hook within its navigation transition. React rolls
	// back the optimistic state when that transition commits or is superseded.
	const [navigating, setNavigating] = useOptimistic(false)
	const [loadingPages, setLoadingPages] = useState(0)
	const register = useCallback(() => {
		setLoadingPages(count => count + 1)
		return () => setLoadingPages(count => count - 1)
	}, [])
	const active = navigating || loadingPages > 0

	return (
		<LoadingContext.Provider value={register}>
			{children}
			<Suspense fallback={null}>
				<NavigationListener onNavigate={setNavigating} />
			</Suspense>
			<PlanetSequence active={active} />
		</LoadingContext.Provider>
	)
}
