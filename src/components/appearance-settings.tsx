'use client'

import { useId } from 'react'
import styles from './theme-mark.module.css'
import type { TimeThemeName } from '@/lib/time-theme'
import { cn } from '@/lib/utils'
import { useClickEffectPreference } from './click-effect-preference'
import { useThemePreference, useTimeTheme } from './time-theme-provider'

const labels = { dawn: '清晨', noon: '正午', sunset: '日落', night: '夜晚' } satisfies Record<TimeThemeName, string>
const names = Object.keys(labels) as TimeThemeName[]

export function ThemeMark({ name }: { name: TimeThemeName }) {
	const dawn = name === 'dawn'
	return (
		<svg
			aria-hidden='true'
			width='20'
			height='20'
			viewBox='0 0 24 24'
			fill='none'
			stroke='currentColor'
			strokeWidth='1.8'
			strokeLinecap='round'
			strokeLinejoin='round'>
			{name === 'night' ? (
				<>
					<path className={styles.moon} d='M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z' />
					<path className={styles.star} d='M16 2v6m-3-3h6' />
					<path className={styles.star} d='M21 8v3m-1.5-1.5h3' />
				</>
			) : name === 'noon' ? (
				<>
					<circle className={styles.sun} cx='12' cy='12' r='4.2' />
					<path className={styles.rays} d='M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M5 5l1.75 1.75M17.25 17.25 19 19M5 19l1.75-1.75M17.25 6.75 19 5' />
				</>
			) : (
				<>
					<svg width='24' height='17' overflow='hidden'>
						<g className={dawn ? styles.rise : styles.set}>
							<circle cx='12' cy='17' r='5' />
							<path d='M2 14.5h2M20 14.5h2M5 9l1.5 1.6M19 9l-1.5 1.6' />
						</g>
					</svg>
					<path className={dawn ? styles.up : styles.down} d={dawn ? 'M12 8V2m-3 3 3-3 3 3' : 'M12 2v6m-3-3 3 3 3-3'} />
					<path d='M2 18h20M5 21h14' />
				</>
			)}
		</svg>
	)
}

type SwitchProps = {
	label: string
	checked: boolean
	disabled?: boolean
	onToggle: () => void
	description?: string
}

function PreferenceSwitch({ label, checked, disabled, onToggle, description }: SwitchProps) {
	return (
		<button
			type='button'
			role='switch'
			aria-checked={checked}
			aria-describedby={description}
			disabled={disabled}
			onClick={onToggle}
			className='text-primary focus-visible:ring-brand/50 flex min-h-8 w-full items-center justify-between rounded text-sm outline-none focus-visible:ring-2 disabled:opacity-50'>
			{label}
			<span className={cn('relative h-6 w-11 rounded-full transition-colors', checked ? 'bg-brand' : 'bg-primary/20')} aria-hidden='true'>
				<span className={cn('absolute top-1 left-1 size-4 rounded-full bg-white shadow-sm transition-transform', checked && 'translate-x-5')} />
			</span>
		</button>
	)
}

export function AppearanceSettings() {
	const { theme } = useTimeTheme()
	const { preference, pinFailed, select } = useThemePreference()
	const clickEffect = useClickEffectPreference()
	const description = useId()
	const active = preference.name ?? theme.name
	const pinned = preference.mode === 'pinned'
	const reset = () => select({ mode: 'auto', name: null })
	const hint = {
		auto: '跟随当地时间自动切换',
		temporary: `本次使用${labels[active]}`,
		pinned: `始终使用${labels[active]}主题`
	}
	return (
		<>
			<div className='grid grid-cols-4 gap-1'>
				{names.map(name => (
					<button
						key={name}
						type='button'
						aria-label={`切换到${labels[name]}主题`}
						aria-pressed={active === name}
						onClick={() => select({ mode: pinned ? 'pinned' : 'temporary', name })}
						className={cn(
							styles.option,
							'text-secondary focus-visible:ring-brand/45 flex flex-col items-center gap-1 rounded-xl border border-transparent px-1 py-2 text-[11px] transition-colors outline-none focus-visible:ring-2',
							active === name ? 'border-brand/45 bg-brand/10 text-brand' : 'hover:bg-brand/8 hover:text-brand'
						)}>
						<ThemeMark name={name} />
						<span>{labels[name]}</span>
					</button>
				))}
			</div>
			<div className='border-border mt-3 border-t pt-2'>
				<PreferenceSwitch
					label='固定主题'
					checked={pinned}
					onToggle={pinned ? reset : () => select({ mode: 'pinned', name: active })}
					description={description}
				/>
				<div className='text-secondary mb-2 flex items-center gap-2 text-[11px] leading-4'>
					<span id={description} role='status'>
						{pinFailed ? '浏览器无法保存主题偏好' : hint[preference.mode]}
					</span>
					{preference.mode === 'temporary' && (
						<button type='button' onClick={reset} className='text-primary decoration-brand/60 hover:text-brand underline underline-offset-2'>
							恢复自动
						</button>
					)}
				</div>
				<PreferenceSwitch
					label='点击动画'
					checked={clickEffect.enabled}
					disabled={!clickEffect.ready}
					onToggle={() => clickEffect.setEnabled(!clickEffect.enabled)}
				/>
			</div>
		</>
	)
}
