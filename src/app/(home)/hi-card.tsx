'use client'

import { useSize } from '@/hooks/use-size'
import { homePosition } from '@/lib/home-position'
import Card from '@/components/card'
import cardStyles from '@/config/card-styles.json'
import AnimatedCore from './animated-core'
import cardAppearance from './hi-card.module.css'
import Starfield from './starfield'

function getGreeting() {
	const hour = new Date().getHours()

	if (hour >= 6 && hour < 12) {
		return 'Good Morning'
	} else if (hour >= 12 && hour < 18) {
		return 'Good Afternoon'
	} else if (hour >= 18 && hour < 22) {
		return 'Good Evening'
	} else {
		return 'Good Night'
	}
}

export default function HiCard() {
	const ready = useSize(state => state.init)
	const styles = cardStyles.hiCard

	const position = homePosition(styles, -styles.width / 2, -styles.height / 2)

	return (
		<Card
			order={styles.order}
			width={styles.width}
			height={styles.height}
			position={position}
			className={`${cardAppearance.surface} core-card overflow-hidden p-0 text-center max-sm:relative max-sm:inset-auto!`}>
			{/* Only the browser knows whether the saved theme needs a second star canvas. */}
			{ready && <Starfield />}
			<AnimatedCore className={`${cardAppearance.planet} absolute inset-0 h-full w-full rounded-[40px] [&>div]:scale-[1.15] [&>img]:scale-[1.15]`} />
			<div aria-hidden='true' className={cardAppearance.lowerShade} />
			<div className='pointer-events-none absolute right-6 bottom-4 left-6 z-20'>
				<h1 className={`${cardAppearance.greeting} font-averia text-2xl leading-none`}>{ready ? getGreeting() : 'Hello'}</h1>
			</div>
		</Card>
	)
}
