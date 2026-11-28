import { getDateTimeParts, getUtcOffsetLabel, type Coordinates } from './solar'

const version = '0.1.138'
const source = `https://cdn.jsdelivr.net/npm/@winrisef/world-cities@${version}/data/`
const fallback = `https://unpkg.com/@winrisef/world-cities@${version}/data/`
const countryBatch = 8
const fold = (name: string | null | undefined) => (name ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
const normalize = (name: string | null | undefined) => fold(name).replace(/[^\p{L}\p{N}]/gu, '')

type Names = { zh: string | null; en: string; pinyin: string | null; aliases?: string[]; code?: string | null }
type Country = Names & { id: string }
type Region = Names & { id: string; children?: Region[] }
type City = Names &
	Coordinates & { id: string; region: string | null; subregion?: string; kind: 'city' | 'capital' | 'municipality' | 'prefecture' | 'locality'; timeZone: string }
type Route = [name: string, countries: string]

export type Place = Coordinates & {
	id: string
	name: string
	en: string
	country: string
	region: string | null
	timeZone: string
}

type Match = { city: City; country: Country; region: string | null; rank: number }
export type PlaceResults = { places: Place[]; more: boolean; refine: boolean }

const requests = new Map<string, Promise<unknown>>()
function load<T>(path: string): Promise<T> {
	if (!requests.has(path)) {
		async function fetchFrom(base: string) {
			const response = await fetch(base + path, { cache: 'force-cache' })
			if (!response.ok) throw new Error('地点数据加载失败')
			return response.json()
		}
		requests.set(
			path,
			fetchFrom(source)
				.catch(() => fetchFrom(fallback))
				.catch(error => {
					requests.delete(path)
					throw error
				})
		)
	}
	return requests.get(path) as Promise<T>
}

export const loadCountries = () => load<Country[]>('countries.json')

const fullNames = (place: Names) => [place.zh, place.en, place.pinyin, place.code, ...(place.aliases ?? [])].map(normalize).filter(Boolean)

function names(place: Names) {
	const terms = fullNames(place)
	for (const name of [place.en, ...(place.aliases ?? [])]) {
		const words = fold(name).split(/[^\p{L}\p{N}]+/gu).filter(Boolean)
		for (let i = 1; i < words.length; i++) {
			const term = words.slice(i).join('')
			if (/^\p{Script=Latin}/u.test(term) && term.length >= 3) terms.push(term)
		}
	}
	return terms
}

function nameRank(terms: string[], term: string) {
	return terms.includes(term) ? 0 : terms.some(name => name.startsWith(term)) ? 1 : Infinity
}

function countryNames(country: Country) {
	return [...names(country), normalize(country.id)]
}

function bucket(term: string) {
	const chars = [...term]
	const prefix = chars.slice(0, /\p{Script=Han}/u.test(chars[0]) ? 1 : 2)
	return (prefix.reduce((hash, char) => hash * 31 + char.codePointAt(0)!, 0) % 128).toString(16).padStart(2, '0')
}

async function countryMatches(country: Country, term: string): Promise<Match[]> {
	const [regions, cities] = await Promise.all([load<Region[]>(`regions/${country.id}.json`), load<City[]>(`cities/${country.id}.json`)])
	const regionMap = new Map<string, { label: string; rank: number }>()
	for (const region of regions) {
		const label = region.zh || region.en
		regionMap.set(region.id, { label, rank: nameRank(names(region), term) })
		for (const child of region.children ?? []) regionMap.set(child.id, { label: `${label} · ${child.zh || child.en}`, rank: nameRank(names(child), term) })
	}
	const countryRank = nameRank(countryNames(country), term)
	return cities.flatMap(city => {
		const region = city.region && regionMap.get(city.region)
		const child = city.subregion && regionMap.get(city.subregion)
		const regionRank = Math.min(region ? region.rank : Infinity, child ? child.rank : Infinity)
		const rank = countryRank === 0 ? 4 : Math.min(nameRank(names(city), term), 2 + regionRank, 4 + countryRank)
		return Number.isFinite(rank) ? [{ city, country, region: (child || region || null)?.label ?? null, rank }] : []
	})
}

const kindRank = { capital: 0, city: 1, prefecture: 2, municipality: 3, locality: 4 }
function placeFor({ city, country, region }: Match): Place {
	return { id: city.id, name: city.zh || city.en, en: city.en, country: country.zh || country.en, region, lat: city.lat, lon: city.lon, timeZone: city.timeZone }
}

export async function searchPlaces(query: string, limit = countryBatch): Promise<PlaceResults> {
	const term = normalize(query)
	if (!term) return { places: [], more: false, refine: false }
	const countries = await loadCountries()
	const exactCountries = new Set(countries.filter(country => [...fullNames(country), normalize(country.id)].includes(term)).map(country => country.id))
	if (!exactCountries.size && [...term].length < 2 && !/^\p{Script=Han}/u.test(term)) return { places: [], more: false, refine: true }
	const routes = await load<Route[]>(`search/${bucket(term)}.json`)
	const ranks = new Map<string, number>([...exactCountries].map(id => [id, 0]))
	for (const [name, codes] of routes) {
		if (name !== term && (exactCountries.size || !name.startsWith(term))) continue
		for (const code of codes.match(/../g) ?? []) ranks.set(code, Math.min(ranks.get(code) ?? Infinity, name === term ? 0 : 1))
	}
	const candidates = countries.filter(country => ranks.has(country.id)).sort((a, b) => Number(exactCountries.has(b.id)) - Number(exactCountries.has(a.id)) || ranks.get(a.id)! - ranks.get(b.id)!)
	const exactCount = candidates.filter(country => ranks.get(country.id) === 0).length
	// Avoid downloading dozens of countries for an ambiguous short prefix.
	if (candidates.length > limit && !exactCount) return { places: [], more: false, refine: true }
	const selectedCount = exactCount && limit === countryBatch ? Math.min(limit, exactCount) : limit
	const matches = (await Promise.all(candidates.slice(0, selectedCount).map(country => countryMatches(country, term)))).flat()
	matches.sort((a, b) => a.rank - b.rank || kindRank[a.city.kind] - kindRank[b.city.kind])
	const cap = 40 * Math.ceil(limit / countryBatch)
	const more = candidates.length > selectedCount || matches.length > cap
	if (!exactCountries.size) return { places: matches.slice(0, cap).map(placeFor), more, refine: false }

	// Show the capital and cities with distinct current UTC offsets first.
	const now = new Date()
	const offsets = new Map<string, string>()
	const first = new Map<string, Place>()
	const other: Place[] = []
	const rest: Place[] = []
	for (const match of matches) {
		const place = placeFor(match)
		if (!exactCountries.has(match.country.id)) {
			if (other.length < cap) other.push(place)
			continue
		}
		let offset = offsets.get(place.timeZone)
		if (!offset) {
			offset = getUtcOffsetLabel(now, place.timeZone)
			offsets.set(place.timeZone, offset)
		}
		const key = `${match.country.id}:${offset}`
		if (!first.has(key)) first.set(key, place)
		else if (rest.length < cap) rest.push(place)
	}
	return { places: [...first.values(), ...other, ...rest].slice(0, cap), more, refine: false }
}

export function placeTimes(places: Place[], now: Date) {
	const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
	const clocks = new Map<string, string>()
	return places.map(place => {
		let time = clocks.get(place.timeZone)
		if (!time) {
			const { year, month, day, hour, minute } = getDateTimeParts(now, place.timeZone)
			const days = (Date.UTC(+year, +month - 1, +day) - today) / 86_400_000
			const prefix = days === 0 ? '' : days === 1 ? '明天 ' : days === -1 ? '昨天 ' : `${month}-${day} `
			time = `${prefix}${hour}:${minute}`
			clocks.set(place.timeZone, time)
		}
		return { place, time }
	})
}
