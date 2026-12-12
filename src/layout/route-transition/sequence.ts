// Sprite order matches the eight frames in planets.webp.
const bodies = [
	{ name: 'Mercury', scatter: -0.8 },
	{ name: 'Venus', scatter: 0.9 },
	{ name: 'Earth', scatter: -0.65 },
	{ name: 'Mars', scatter: 0.75 },
	{ name: 'Jupiter', scatter: -0.85 },
	{ name: 'Saturn', scatter: 0.9 },
	{ name: 'Uranus', scatter: -0.6 },
	{ name: 'Neptune', scatter: 0.65 }
]

export const planets = bodies.map(({ name, scatter }, index) => {
	// Distances are percentages of stage width. A larger local radius
	// preserves the rise height while keeping the horizontal bend shallow.
	const slotOffset = 12 + index * 10.85
	const travelAngle = Math.min(Math.PI / 7, (8 + index * 0.95) / slotOffset)
	const verticalTravel = slotOffset * Math.sin(travelAngle)
	const radius = slotOffset * 3
	const sweep = (100 * Math.asin(verticalTravel / radius)) / (2 * Math.PI)
	return {
		name,
		sweep,
		scatterDistance: sweep * scatter,
		style: {
			'--orbit-radius': radius + 'cqw',
			'--slot-offset': slotOffset + 'cqw',
			'--frame': (index * 100) / (bodies.length - 1) + '%'
		}
	}
})

export const showDelayMs = 150
export const planetIntervalMs = 200
export const riseMs = 420
export const exitMs = 260
// Slow feedback depends on total wait time, independently of the entry cadence.
export const scatterAtMs = 3500
