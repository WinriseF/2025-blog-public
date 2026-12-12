export type TimeThemeName = 'dawn' | 'noon' | 'sunset' | 'night'

export type TimeTheme = {
	name: TimeThemeName
	colors: {
		brand: string
		brandSecondary: string
		primary: string
		secondary: string
		bg: string
		border: string
		card: string
		article: string
		bubbles: string[]
	}
	atmosphere: {
		background: string[]
		glows: string[]
		glowOpacity: number
		noiseOpacity: number
		starOpacity: number
		bubbleCount: number
		minRadius: number
		maxRadius: number
		bottomBandStart: number
		speed: number
		targetFps: number
	}
}

export const timeThemes: Record<TimeThemeName, TimeTheme> = {
	dawn: {
		name: 'dawn',
		colors: {
			brand: '#7BA7FF',
			brandSecondary: '#F5A7C8',
			primary: '#2E4A55',
			secondary: '#768A96',
			bg: '#EAF1F4',
			border: '#FFFFFFB8',
			card: '#FFFFFF72',
			article: '#FFFFFFD6',
			bubbles: ['#B8D7FF', '#F6CAD8', '#DCE7C7', '#B4C6E8']
		},
		atmosphere: {
			background: ['#EAF7F7', '#FFF3D6', '#F7FAFF'],
			glows: ['#BEEAF0', '#F8DFA8', '#FFFFFF', '#C8DAFF'],
			glowOpacity: 0.46,
			noiseOpacity: 0.035,
			starOpacity: 0,
			bubbleCount: 5,
			minRadius: 280,
			maxRadius: 460,
			bottomBandStart: 0.48,
			speed: 0.08,
			targetFps: 6
		}
	},
	noon: {
		name: 'noon',
		colors: {
			brand: '#35BFAB',
			brandSecondary: '#7CCBFF',
			primary: '#334F52',
			secondary: '#72858A',
			bg: '#F1F0E8',
			border: '#FFFFFF',
			card: '#FFFFFF72',
			article: '#FFFFFFD8',
			bubbles: ['#B7E6D4', '#F3E58F', '#BDE7FF', '#C7D889']
		},
		atmosphere: {
			background: ['#F4F8FA', '#E8F1F6', '#EEF5F1'],
			glows: ['#BDE7FF', '#B7E6D4', '#FFFFFF', '#35BFAB'],
			glowOpacity: 0.36,
			noiseOpacity: 0.028,
			starOpacity: 0,
			bubbleCount: 6,
			minRadius: 260,
			maxRadius: 430,
			bottomBandStart: 0.58,
			speed: 0.07,
			targetFps: 6
		}
	},
	sunset: {
		name: 'sunset',
		colors: {
			brand: '#F06C8F',
			brandSecondary: '#F4B65F',
			primary: '#4B3D43',
			secondary: '#8C7774',
			bg: '#F3E9DF',
			border: '#FFFFFFB8',
			card: '#FFFFFF66',
			article: '#FFF7EBD8',
			bubbles: ['#F4B65F', '#F06C8F', '#B98BE8', '#F5D083']
		},
		atmosphere: {
			background: ['#FFF0E4', '#F3E7FF', '#FFE7EF'],
			glows: ['#F4B65F', '#F06C8F', '#B98BE8', '#FFD6A5'],
			glowOpacity: 0.54,
			noiseOpacity: 0.04,
			starOpacity: 0,
			bubbleCount: 7,
			minRadius: 300,
			maxRadius: 520,
			bottomBandStart: 0.42,
			speed: 0.1,
			targetFps: 8
		}
	},
	night: {
		name: 'night',
		colors: {
			brand: '#8B8CFF',
			brandSecondary: '#39D4C8',
			primary: '#DDE8E6',
			secondary: '#91A5AA',
			bg: '#10181B',
			border: '#FFFFFF24',
			card: '#182326A8',
			article: '#182326D8',
			bubbles: ['#243A70', '#4E2A72', '#123E42', '#2D3D57']
		},
		atmosphere: {
			background: ['#0E171A', '#14212B', '#101827'],
			glows: ['#243A70', '#4E2A72', '#123E42', '#39D4C8'],
			glowOpacity: 0.38,
			noiseOpacity: 0.06,
			starOpacity: 0.55,
			bubbleCount: 6,
			minRadius: 220,
			maxRadius: 420,
			bottomBandStart: 0.5,
			speed: 0.055,
			targetFps: 5
		}
	}
}

// Each entry ends at the given local hour. Night continues across midnight.
const schedule = [
	[5, 'night'],
	[9, 'dawn'],
	[16, 'noon'],
	[19, 'sunset']
] as const

function currentPeriod(date: Date) {
	return schedule.find(([end]) => date.getHours() < end)
}

export function getTimeThemeName(date = new Date()): TimeThemeName {
	return currentPeriod(date)?.[1] ?? 'night'
}

export function getTimeTheme(date = new Date()) {
	return timeThemes[getTimeThemeName(date)]
}

export function getMsUntilNextTimeTheme(date = new Date()) {
	const next = new Date(date)
	const period = currentPeriod(date)
	if (!period) next.setDate(next.getDate() + 1)
	next.setHours(period?.[0] ?? schedule[0][0], 0, 0, 0)
	return Math.max(next.getTime() - date.getTime() + 1000, 1000)
}

export const manualThemeStorageKey = 'blog-time-theme'
export const pinnedThemeStorageKey = 'blog-pinned-theme'

export type ThemePreference = { mode: 'auto'; name: null } | { mode: 'temporary' | 'pinned'; name: TimeThemeName }

export function readThemePreference(): ThemePreference {
	for (const mode of ['pinned', 'temporary'] as const) {
		try {
			const name = mode === 'pinned' ? localStorage.getItem(pinnedThemeStorageKey) : sessionStorage.getItem(manualThemeStorageKey)
			if (name && Object.hasOwn(timeThemes, name)) return { mode, name: name as TimeThemeName }
		} catch {
			// Either storage area may be unavailable independently.
		}
	}
	return { mode: 'auto', name: null }
}

export function setTemporaryTheme(name: TimeThemeName | null) {
	try {
		if (name) sessionStorage.setItem(manualThemeStorageKey, name)
		else sessionStorage.removeItem(manualThemeStorageKey)
	} catch {
		// Temporary selection still works in memory.
	}
}

export function saveThemePreference(preference: ThemePreference) {
	if (preference.mode !== 'temporary') {
		try {
			if (preference.mode === 'pinned') localStorage.setItem(pinnedThemeStorageKey, preference.name)
			else localStorage.removeItem(pinnedThemeStorageKey)
		} catch {
			if (preference.mode === 'pinned') return false
		}
	}
	setTemporaryTheme(preference.mode === 'temporary' ? preference.name : null)
	return true
}

// Only these properties are needed before React loads, not the atmosphere settings.
function themeProperties({ name, colors }: TimeTheme) {
	return {
		'--color-brand': colors.brand,
		'--color-brand-secondary': colors.brandSecondary,
		'--color-primary': colors.primary,
		'--color-secondary': colors.secondary,
		'--color-bg': colors.bg,
		'--color-border': colors.border,
		'--color-card': colors.card,
		'--color-article': colors.article,
		'color-scheme': name === 'night' ? 'dark' : 'light'
	}
}

export function applyTimeTheme(theme: TimeTheme, target: HTMLElement) {
	target.dataset.timeTheme = theme.name
	for (const [key, value] of Object.entries(themeProperties(theme))) target.style.setProperty(key, value)
}

export function getTimeThemeInitScript() {
	const properties = Object.fromEntries(Object.values(timeThemes).map(theme => [theme.name, themeProperties(theme)]))
	return `
		(() => {
			const themes = ${JSON.stringify(properties)};
			const hour = new Date().getHours();
			let name = ${JSON.stringify(schedule)}.find(([end]) => hour < end)?.[1] ?? 'night';
			try { const saved = sessionStorage.getItem('${manualThemeStorageKey}'); if (Object.hasOwn(themes, saved)) name = saved; } catch {}
			try { const pinned = localStorage.getItem('${pinnedThemeStorageKey}'); if (Object.hasOwn(themes, pinned)) name = pinned; } catch {}
			const root = document.documentElement;
			root.dataset.timeTheme = name;
			for (const [key, value] of Object.entries(themes[name])) root.style.setProperty(key, value);
		})();
	`
}
