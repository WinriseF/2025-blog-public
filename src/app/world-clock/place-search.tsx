'use client'

import { Search, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { loadCountries, placeTimes, searchPlaces, type Place, type PlaceResults } from '@/lib/world-clock/places'
import styles from './world-clock.module.css'

const label = '搜索国家、行政区或城市'
const initialRequest = { query: '', limit: 8 }

export function PlaceSearch({ now, onSelect }: { now: Date; onSelect: (place: Place) => void }) {
	const root = useRef<HTMLDivElement>(null)
	const trigger = useRef<HTMLButtonElement>(null)
	const [open, setOpen] = useState(false)
	const [request, setRequest] = useState(initialRequest)
	const [state, setState] = useState<PlaceResults | 'loading' | 'error' | null>(null)
	const [composing, setComposing] = useState(false)
	const { query, limit } = request
	const found = typeof state === 'object' ? state : null
	const minute = Math.floor(now.getTime() / 60_000)
	const results = useMemo(() => placeTimes(found?.places ?? [], new Date(minute * 60_000)), [found, minute])

	function search(query: string, limit = initialRequest.limit) {
		setRequest({ query, limit })
		setState(query.trim() ? 'loading' : null)
	}

	useEffect(() => {
		if (!open || composing) return
		const query = request.query.trim()
		let current = true
		const timer = window.setTimeout(async () => {
			try {
				const result = query ? await searchPlaces(query, request.limit) : await loadCountries().then(() => null)
				if (current) setState(result)
			} catch {
				if (current) setState('error')
			}
		}, query ? 180 : 0)
		return () => {
			current = false
			window.clearTimeout(timer)
		}
	}, [open, request, composing])

	function close() {
		setOpen(false)
		trigger.current?.focus({ preventScroll: true })
	}

	function choose(place: Place) {
		onSelect(place)
		close()
	}

	useEffect(() => {
		if (!open) return
		const outside = (event: PointerEvent) => {
			if (!root.current?.contains(event.target as Node)) setOpen(false)
		}
		document.addEventListener('pointerdown', outside)
		return () => document.removeEventListener('pointerdown', outside)
	}, [open])

	return (
		<div
			ref={root}
			className={styles.placeSearch}
			onBlur={event => {
				if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
			}}
			onKeyDown={event => {
				if (!open || event.nativeEvent.isComposing) return
				const target = event.target as HTMLElement
				if (event.key === 'Escape') {
					event.preventDefault()
					close()
				} else if (target instanceof HTMLInputElement && event.key === 'Enter' && results.length) {
					event.preventDefault()
					choose(results[0].place)
				} else if (results.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
					const row = target.closest('li')
					if (!row && !(target instanceof HTMLInputElement && event.key === 'ArrowDown')) return
					const next = row
						? event.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling
						: root.current?.querySelector('li')
					event.preventDefault()
					if (next) next.querySelector('button')?.focus()
					else if (event.key === 'ArrowUp') root.current?.querySelector('input')?.focus()
				}
			}}>
			<button
				type='button'
				ref={trigger}
				className={styles.iconButton}
				aria-label={label}
				title={label}
				aria-expanded={open}
				onClick={() => {
					if (!open) {
						search('')
						setComposing(false)
					}
					setOpen(!open)
				}}>
				{open ? <X size={15} /> : <Search size={15} />}
			</button>
			{open && (
				<div className={styles.searchPanel} role='search' aria-label='地点搜索'>
					<label className={styles.searchField}>
						<Search size={16} aria-hidden='true' />
						<input
							type='search'
							autoFocus
							aria-label={label}
							placeholder={label}
							value={query}
							autoComplete='off'
							onChange={event => search(event.target.value)}
							onCompositionStart={() => setComposing(true)}
							onCompositionEnd={event => {
								setComposing(false)
								search(event.currentTarget.value)
							}}
						/>
					</label>
					{state === 'error' ? (
						<p role='status'>地点数据加载失败 <button type='button' onClick={() => search(query, limit)}>重试</button></p>
					) : state === 'loading' ? (
						<p role='status'>正在搜索…</p>
					) : found?.refine ? (
						<p role='status'>请输入更完整的地名</p>
					) : found && !results.length ? (
						<p role='status'>未找到匹配地点</p>
					) : null}
					{!!results.length && (
						<ul aria-label='匹配地点'>
							{results.map(({ place, time }) => (
								<li key={place.id}>
									<button type='button' onClick={() => choose(place)}>
										<span>
											{place.name}
											<small>
												{[/[a-z]/i.test(query) && place.en !== place.name ? place.en : null, place.country, place.region].filter(Boolean).join(' · ')}
											</small>
										</span>
										<time>{time}</time>
									</button>
								</li>
							))}
						</ul>
					)}
					{found?.more && <p><button type='button' onClick={() => search(query, limit + 8)}>更多结果</button></p>}
				</div>
			)}
		</div>
	)
}
