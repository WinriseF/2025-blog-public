'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
	applyTimeTheme,
	readThemePreference,
	saveThemePreference,
	pinnedThemeStorageKey,
	setTemporaryTheme,
	type ThemePreference,
	getMsUntilNextTimeTheme,
	getTimeTheme,
	timeThemes,
	type TimeTheme,
	type TimeThemeName
} from '@/lib/time-theme'

const TimeThemeContext = createContext({ theme: getTimeTheme(), transitioning: false })
const PreferenceContext = createContext<{
	preference: ThemePreference
	pinFailed: boolean
	select: (next: ThemePreference) => void
} | null>(null)

function getInitialThemeFromDom(): TimeTheme {
	if (typeof document === 'undefined') return getTimeTheme()

	const name = document.documentElement.dataset.timeTheme as TimeThemeName | undefined
	return name && timeThemes[name] ? timeThemes[name] : getTimeTheme()
}

export function TimeThemeProvider({ children }: { children: React.ReactNode }) {
	const [theme, setTheme] = useState(getInitialThemeFromDom)
	const [preference, setPreference] = useState(readThemePreference)
	const [pinFailed, setPinFailed] = useState(false)
	const [transitioning, setTransitioning] = useState(false)
	const themeTransitionId = useRef(0)
	const requestedTheme = useRef(theme.name)

	const applyTheme = useCallback((nextTheme: TimeTheme) => {
		const root = document.documentElement
		requestedTheme.current = nextTheme.name
		if (root.dataset.timeTheme === nextTheme.name) return

		const updateTheme = () => {
			if (requestedTheme.current !== nextTheme.name) return
			applyTimeTheme(nextTheme, root)
			flushSync(() => setTheme(nextTheme))
		}

		if (!document.startViewTransition || document.hidden) {
			updateTheme()
			return
		}

		const transitionId = ++themeTransitionId.current
		root.classList.add('time-theme-transitioning')
		flushSync(() => setTransitioning(true))
		const transition = document.startViewTransition(updateTheme)
		const finish = () => {
			if (themeTransitionId.current !== transitionId) return
			root.classList.remove('time-theme-transitioning')
			setTransitioning(false)
		}

		void transition.finished.then(finish, finish)
	}, [])

	useEffect(() => {
		if (preference.mode !== 'auto') return

		let timer: number

		const updateTheme = () => {
			applyTheme(getTimeTheme())

			window.clearTimeout(timer)
			timer = window.setTimeout(updateTheme, getMsUntilNextTimeTheme())
		}

		timer = window.setTimeout(updateTheme, getMsUntilNextTimeTheme())
		document.addEventListener('visibilitychange', updateTheme)

		return () => {
			window.clearTimeout(timer)
			document.removeEventListener('visibilitychange', updateTheme)
		}
	}, [applyTheme, preference.mode])

	const commitPreference = useCallback(
		(next: ThemePreference) => {
			setPinFailed(false)
			setPreference(next)
			applyTheme(next.name ? timeThemes[next.name] : getTimeTheme())
		},
		[applyTheme]
	)

	useEffect(() => {
		// Only sync the shared pin. Never write it back from a storage event.
		const sync = (event: StorageEvent) => {
			if (event.key !== pinnedThemeStorageKey && event.key !== null) return
			if (event.storageArea !== window.localStorage) return
			const next = readThemePreference()
			if (event.key === null && preference.mode !== 'pinned' && next.mode !== 'pinned') return
			setTemporaryTheme(null)
			commitPreference(next.mode === 'pinned' ? next : { mode: 'auto', name: null })
		}
		window.addEventListener('storage', sync)
		return () => window.removeEventListener('storage', sync)
	}, [commitPreference, preference.mode])

	const select = useCallback(
		(next: ThemePreference) => {
			if (saveThemePreference(next)) commitPreference(next)
			else setPinFailed(true)
		},
		[commitPreference]
	)

	const appearance = useMemo(() => ({ theme, transitioning }), [theme, transitioning])
	const controls = useMemo(() => ({ preference, pinFailed, select }), [preference, pinFailed, select])

	return (
		<TimeThemeContext.Provider value={appearance}>
			<PreferenceContext.Provider value={controls}>{children}</PreferenceContext.Provider>
		</TimeThemeContext.Provider>
	)
}

export function useTimeTheme() {
	return useContext(TimeThemeContext)
}

export function useThemePreference() {
	const controls = useContext(PreferenceContext)
	if (!controls) throw new Error('useThemePreference requires TimeThemeProvider')
	return controls
}
