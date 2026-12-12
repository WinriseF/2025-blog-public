'use client'

import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { exitMs, planetIntervalMs, planets, riseMs, scatterAtMs, showDelayMs } from './sequence'
import styles from './planet-sequence.module.css'

const slowMessage = '响应较慢，仍在加载…'
const stageStyle = {
	'--exit-duration': exitMs + 'ms',
	'--planet-motion-duration': riseMs + 'ms',
	'--atlas-width': planets.length * 100 + '%'
} as CSSProperties

function OrbitingPlanet({ planet, active, spread }: { planet: (typeof planets)[number]; active: boolean; spread: boolean }) {
	const ref = useRef<HTMLDivElement>(null)
	const target = active ? (spread ? planet.scatterDistance : 0) : -planet.sweep

	useLayoutEffect(() => {
		const element = ref.current
		if (!element || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
		const start = element.style.offsetDistance || planet.sweep + '%'
		const motion = element.animate([{ offsetDistance: start }, { offsetDistance: target + '%' }], {
			duration: active ? riseMs : exitMs,
			easing: active ? 'cubic-bezier(.22,.58,.28,1)' : 'cubic-bezier(.4,0,.75,.6)',
			fill: 'both'
		})
		return () => {
			// If navigation finishes during entry, depart from the current position.
			element.style.offsetDistance = getComputedStyle(element).offsetDistance
			motion.cancel()
		}
	}, [active, planet, target])

	return (
		<div ref={ref} className={styles.slot} style={planet.style as CSSProperties}>
			<span className={styles.planet} />
		</div>
	)
}

export function PlanetSequence({ active: pending }: { active: boolean }) {
	const [active, setActive] = useState(pending)
	const [visibleCount, setVisibleCount] = useState(0)
	const [spread, setSpread] = useState(false)

	// RouteLoading registers in a layout effect during the router commit. Give
	// that update a chance to cancel the exit without restarting the sequence.
	useLayoutEffect(() => {
		if (pending) {
			setActive(true)
			return
		}
		if (!active) return
		const finish = window.setTimeout(() => setActive(false), 0)
		return () => window.clearTimeout(finish)
	}, [pending, active])

	useLayoutEffect(() => {
		if (!active) {
			const hide = window.setTimeout(() => setVisibleCount(0), exitMs)
			return () => window.clearTimeout(hide)
		}
		// A new navigation may start while the previous planets are still exiting.
		setVisibleCount(0)
		setSpread(false)
		const timers = planets.map((_, index) => window.setTimeout(() => setVisibleCount(index + 1), showDelayMs + planetIntervalMs * index))
		timers.push(window.setTimeout(() => setSpread(true), scatterAtMs))
		return () => timers.forEach(window.clearTimeout)
	}, [active])

	const status = spread ? slowMessage : '正在打开页面'
	return (
		<>
			{visibleCount > 0 && (
				<div className={styles.stage} aria-hidden='true' data-active={active} data-spread={spread} style={stageStyle}>
					<span className={styles.sun} />
					<div className={styles.row}>
						{planets.slice(0, visibleCount).map(planet => (
							<OrbitingPlanet key={planet.name} planet={planet} active={active} spread={spread} />
						))}
					</div>
					<span className={styles.message}>{slowMessage}</span>
				</div>
			)}
			<span className='sr-only' role='status'>
				{active ? status : ''}
			</span>
		</>
	)
}
