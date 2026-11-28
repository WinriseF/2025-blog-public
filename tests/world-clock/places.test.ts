import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const name = (zh: string, en: string, pinyin: string) => ({ zh, en, pinyin })
const countries = [
	{ id: 'CN', ...name('中国', 'China', 'zhong guo') },
	{ id: 'US', ...name('美国', 'United States', 'mei guo') },
	{ id: 'IN', ...name('印度', 'India', 'yin du') },
	{ id: 'GE', ...name('格鲁吉亚', 'Georgia', 'ge lu ji ya') }
]
const city = (id: string, zh: string, en: string, pinyin: string, region: string, lat: number, lon: number, kind = 'city', timeZone = 'Asia/Shanghai') => ({
	id,
	...name(zh, en, pinyin),
	region,
	lat,
	lon,
	kind,
	timeZone
})
const data: Record<string, unknown> = {
	'countries.json': countries,
	'regions/CN.json': [{ id: 'xz', ...name('西藏自治区', 'Tibet', 'xi zang zi zhi qu') }],
	'cities/CN.json': [city('lhasa', '拉萨', 'Lhasa', 'la sa', 'xz', 29.65, 91.12), city('shigatse', '日喀则', 'Shigatse', 'ri ka ze', 'xz', 29.27, 88.88), city('linzhi', '林芝', 'Linzhi', 'lin zhi', 'xz', 29.5487912, 94.6384738)],
	'regions/US.json': [{ id: 'ga', ...name('乔治亚州', 'Georgia', 'qiao zhi ya zhou') }, { id: 'ca', ...name('加利福尼亚州', 'California', 'jia li fu ni ya zhou') }],
	'cities/US.json': [
		city('alcoa', '美国铝业公司', 'Alcoa', 'mei guo lv ye gong si', '', 35.79, -83.97, 'city', 'America/New_York'),
		city('ny', '纽约', 'New York', 'niu yue', '', 40.71, -74.01, 'city', 'America/New_York'),
		city('la', '洛杉矶', 'Los Angeles', 'luo shan ji', 'ca', 34.05, -118.24, 'city', 'America/Los_Angeles'),
		city('dc', '华盛顿', 'Washington D.C.', 'hua sheng dun', '', 38.9, -77.04, 'capital', 'America/New_York'),
		city('atl', '亚特兰大', 'Atlanta', 'ya te lan da', 'ga', 33.75, -84.39, 'city', 'America/New_York'),
		...Array.from({ length: 44 }, (_, i) => city('ca' + i, `城市${i}`, `City ${i}`, 'cheng shi', 'ca', 34, -118, 'city', 'America/Los_Angeles'))
	],
	'regions/GE.json': [],
	'cities/GE.json': [city('tbilisi', '第比利斯', 'Tbilisi', 'di bi li si', '', 41.7, 44.8, 'capital', 'Asia/Tbilisi')],
	'regions/IN.json': [],
	'cities/IN.json': [city('mumbai', '孟买', 'Greater Mumbai', 'meng mai', '', 19.08, 72.88, 'city', 'Asia/Kolkata')],
	'search/75.json': [['lasa', 'CN']],
	'search/7c.json': [['lhasa', 'CN']],
	'search/49.json': [['拉萨', 'CN']],
	'search/7f.json': [['西藏自治区', 'CN']],
	'search/28.json': [['mumbai', 'IN']],
	'search/0e.json': [['美国', 'US']],
	'search/5e.json': [['georgia', 'GEUS'], ['california', 'US']]
}
const requests: string[] = []
beforeEach(() => {
	vi.resetModules()
	requests.length = 0
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) => {
			const path = url.split('/data/')[1]
			requests.push(path)
			return path in data ? Response.json(data[path]) : new Response(null, { status: 404 })
		})
	)
})
afterEach(() => vi.unstubAllGlobals())

describe('CDN place search', () => {
	it('loads only the country index when opened and caches country shards', async () => {
		const { loadCountries, searchPlaces, placeTimes } = await import('@/lib/world-clock/places')
		await loadCountries()
		expect(requests).toEqual(['countries.json'])
		for (const query of ['拉萨', 'Lhasa', 'la sa']) {
			const result = await searchPlaces(query)
			expect(result.places[0]).toMatchObject({ id: 'lhasa', country: '中国', region: '西藏自治区', timeZone: 'Asia/Shanghai' })
			expect(placeTimes(result.places, new Date('2026-11-28T00:00:00Z'))[0].time).toContain('08:00')
		}
		expect(requests.filter(p => p === 'cities/CN.json')).toHaveLength(1)
		expect(requests.filter(p => p === 'regions/CN.json')).toHaveLength(1)
		expect(requests.some(p => p === 'cities/US.json')).toBe(false)
	})

	it('finds administrative-region cities and later words in English names', async () => {
		const { searchPlaces } = await import('@/lib/world-clock/places')
		expect((await searchPlaces('西藏')).places.map(p => p.id)).toEqual(['lhasa', 'shigatse', 'linzhi'])
		expect((await searchPlaces('Mumbai')).places[0].id).toBe('mumbai')
	})

	it('groups a country by its time zones without global data requests', async () => {
		const { searchPlaces } = await import('@/lib/world-clock/places')
		const result = await searchPlaces('美国')
		expect(result.places.slice(0, 2).map(p => p.id)).toEqual(['dc', 'la'])
		expect(result.places.slice(0, 2).map(p => p.timeZone)).toEqual(['America/New_York', 'America/Los_Angeles'])
		expect(requests.sort()).toEqual(['cities/US.json', 'countries.json', 'regions/US.json', 'search/0e.json'])
		expect((await searchPlaces('a')).refine).toBe(true)
	})

	it('keeps the current standard time consistent for selected Chinese border cities', async () => {
		const { searchPlaces, placeTimes } = await import('@/lib/world-clock/places')
		const { getWorldClockReading } = await import('@/lib/world-clock/solar')
		const { places } = await searchPlaces('西藏')
		const now = new Date('2026-11-28T00:00:00Z')
		const linzhi = places.find(place => place.id === 'linzhi')!
		expect(linzhi.timeZone).toBe('Asia/Shanghai')
		expect(new Set(placeTimes(places, now).map(p => p.time)).size).toBe(1)
		expect(getWorldClockReading(now, linzhi, linzhi.timeZone).standardTime).toBe('08:00:00')
	})

	it('keeps both countries and administrative regions with the same name', async () => {
		const { searchPlaces } = await import('@/lib/world-clock/places')
		const result = await searchPlaces('Georgia')
		expect(result.places.map(place => place.id)).toEqual(['tbilisi', 'atl'])
	})

	it('expands a large single-country result without downloading its data again', async () => {
		const { searchPlaces } = await import('@/lib/world-clock/places')
		const first = await searchPlaces('California')
		expect(first.places).toHaveLength(40)
		expect(first.more).toBe(true)
		const all = await searchPlaces('California', 16)
		expect(all.places).toHaveLength(45)
		expect(all.more).toBe(false)
		expect(requests.filter(path => path === 'cities/US.json')).toHaveLength(1)
	})
})
