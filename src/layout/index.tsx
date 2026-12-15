'use client'
import { PropsWithChildren, useEffect, useState } from 'react'
import { ClickEffectLayer } from './backgrounds/click-effect-layer'
import TimeAtmosphereBackground from './backgrounds/time-atmosphere-background'
import NavCard from '@/components/nav-card'
import { SiteToaster } from './site-toaster'
import { useSize, useSizeInit } from '@/hooks/use-size'
import { ScrollTopButton } from '@/components/scroll-top-button'
import { MusicPlayerProvider } from '@/components/music-player'
import { ClickEffectPreferenceProvider, useClickEffectPreference } from '@/components/click-effect-preference'
import { TimeThemeProvider, useTimeTheme } from '@/components/time-theme-provider'
import { usePathname } from 'next/navigation'
import { WorkbenchContext } from './workbench'

export default function Layout({ children }: PropsWithChildren) {
	return (
		<TimeThemeProvider>
			<ClickEffectPreferenceProvider>
				<ThemedLayout>{children}</ThemedLayout>
			</ClickEffectPreferenceProvider>
		</TimeThemeProvider>
	)
}

function ThemedLayout({ children }: PropsWithChildren) {
	useSizeInit()
	const { maxSM, init } = useSize()
	const { theme: timeTheme } = useTimeTheme()
	const clickEffectPreference = useClickEffectPreference()
	const pathname = usePathname()
	const isOrbitalisRoute = pathname === '/orbitalis'
	const isMeasuringTool = pathname === '/toolbox/ruler' || pathname === '/toolbox/protractor'
	const isDatabaseRoute = pathname === '/toolbox/database'
	const isStackRoute = pathname === '/home' || pathname.startsWith('/home/')
	const isVersionControlRoute = pathname.startsWith('/toolbox/version-control')
	const isVersionControlCallback = pathname === '/toolbox/version-control/agent-return'
	const [workbenchOpen, setWorkbenchOpen] = useState(false)
	const versionControlWorkbenchOpen = isVersionControlRoute && workbenchOpen
	const atmosphereAnimated = pathname !== '/game' && pathname !== '/world-clock' && !isStackRoute && !isOrbitalisRoute && !isDatabaseRoute && !isMeasuringTool
	const clickEffectEnabled = clickEffectPreference.ready && clickEffectPreference.enabled && atmosphereAnimated && !versionControlWorkbenchOpen
	const [reducedMotion, setReducedMotion] = useState<boolean | null>(null)

	useEffect(() => {
		if (init) document.documentElement.classList.remove('home-starting')
	}, [init])

	useEffect(() => {
		const query = window.matchMedia('(prefers-reduced-motion: reduce)')
		const update = () => setReducedMotion(query.matches)
		update()
		query.addEventListener('change', update)
		return () => query.removeEventListener('change', update)
	}, [])

	return (
		<MusicPlayerProvider>
			<SiteToaster />
			{reducedMotion !== null && pathname !== '/pictures' && !isStackRoute && !isOrbitalisRoute && !isDatabaseRoute && !isMeasuringTool ? (
				<TimeAtmosphereBackground animated={atmosphereAnimated} reducedMotion={reducedMotion} theme={timeTheme} />
			) : (
				<div className='bg-bg pointer-events-none fixed inset-0 z-0' />
			)}
			<main className='relative z-10 h-full' data-home={pathname === '/' || undefined}>
				<WorkbenchContext value={setWorkbenchOpen}>{children}</WorkbenchContext>
				{!isStackRoute && !isOrbitalisRoute && !isDatabaseRoute && !isMeasuringTool && !isVersionControlCallback && !versionControlWorkbenchOpen && <NavCard />}
			</main>
			{clickEffectEnabled && reducedMotion === false && <ClickEffectLayer theme={timeTheme} />}

			{!isStackRoute && !isOrbitalisRoute && !isDatabaseRoute && !isMeasuringTool && !isVersionControlRoute && pathname !== '/music' && maxSM && init && (
				<ScrollTopButton className='bg-brand/20 fixed right-6 bottom-8 z-50 shadow-md' />
			)}
		</MusicPlayerProvider>
	)
}
