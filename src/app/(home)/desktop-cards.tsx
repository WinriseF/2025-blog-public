'use client'

import dynamic from 'next/dynamic'
import cardStyles from '@/config/card-styles.json'
import { useSize } from '@/hooks/use-size'

const ClockCard = dynamic(() => import('./clock-card'))
const CalendarCard = dynamic(() => import('./calendar-card'))
const MusicCard = dynamic(() => import('./music-card'))
const ShareCard = dynamic(() => import('./share-card'))
const QuickControlsCard = dynamic(() => import('./quick-controls-card'))

export default function DesktopCards() {
	const desktop = useSize(state => state.init && !state.maxSM)
	if (!desktop) return null

	return (
		<>
			{cardStyles.clockCard?.enabled !== false && <ClockCard />}
			{cardStyles.calendarCard?.enabled !== false && <CalendarCard />}
			{cardStyles.musicCard?.enabled !== false && <MusicCard />}
			{cardStyles.shareCard?.enabled !== false && <ShareCard />}
			{cardStyles.quickControls?.enabled !== false && <QuickControlsCard />}
		</>
	)
}
