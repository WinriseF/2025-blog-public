import { describe, expect, it, vi } from 'vitest'
import { applyTimeTheme, getMsUntilNextTimeTheme, getTimeThemeName, getTimeThemeInitScript, readThemePreference, saveThemePreference, timeThemes } from '../../src/lib/time-theme'

describe('time theme boundaries', () => {
  const local = (hour: number, minute = 0) => new Date(2026, 7, 28, hour, minute, 0, 0)
  it.each([[4, 'night'], [5, 'dawn'], [8, 'dawn'], [9, 'noon'], [15, 'noon'], [16, 'sunset'], [18, 'sunset'], [19, 'night'], [23, 'night']] as const)(
    '%s:00 -> %s', (hour, expected) => expect(getTimeThemeName(local(hour))).toBe(expected)
  )

  it.each([[4, 5], [8, 9], [12, 16], [18, 19], [23, 29]])('schedules the next boundary from %s:30', (hour, nextHour) => {
    expect(getMsUntilNextTimeTheme(local(hour, 30))).toBe(+local(nextHour) - +local(hour, 30) + 1000)
  })

  it('keeps every theme internally named and rendering parameters sane', () => {
    for (const [name, theme] of Object.entries(timeThemes)) {
      expect(theme.name).toBe(name)
      expect(theme.atmosphere.targetFps).toBeGreaterThan(0)
      expect(theme.atmosphere.minRadius).toBeLessThanOrEqual(theme.atmosphere.maxRadius)
      expect(theme.atmosphere.bottomBandStart).toBeGreaterThanOrEqual(0)
      expect(theme.atmosphere.bottomBandStart).toBeLessThanOrEqual(1)
    }
  })
})

describe('time theme preferences', () => {
  function storage() {
    const values = new Map<string, string>()
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key)
    }
  }

  it('bootstraps every palette with the same properties as a live theme change', () => {
    const session = storage()
    vi.stubGlobal('localStorage', storage())
    vi.stubGlobal('sessionStorage', session)
    const init = new Function('document', getTimeThemeInitScript())
    for (const theme of Object.values(timeThemes)) {
      session.setItem('blog-time-theme', theme.name)
      const root = { dataset: {}, style: { setProperty: vi.fn() } }
      init({ documentElement: root })
      const initial = root.style.setProperty.mock.calls
      root.style.setProperty.mockClear()
      applyTimeTheme(theme, root as unknown as HTMLElement)
      expect(initial).toEqual(root.style.setProperty.mock.calls)
    }
  })

  it('uses the same priority before hydration and in React, ignoring invalid values', () => {
    const local = storage(), session = storage()
    vi.stubGlobal('localStorage', local)
    vi.stubGlobal('sessionStorage', session)
    const root = { dataset: { timeTheme: '' }, style: { setProperty: vi.fn() } }
    const init = new Function('document', getTimeThemeInitScript())
    session.setItem('blog-time-theme', 'sunset')
    for (const [saved, name] of [['night', 'night'], ['unknown', 'sunset'], ['constructor', 'sunset']]) {
      local.setItem('blog-pinned-theme', saved)
      init({ documentElement: root })
      expect(root.dataset.timeTheme).toBe(name)
      expect(readThemePreference().name).toBe(name)
    }
  })

  it('replaces a temporary choice on pin and clears both stores on reset', () => {
    vi.stubGlobal('localStorage', storage())
    vi.stubGlobal('sessionStorage', storage())
    saveThemePreference({ mode: 'temporary', name: 'dawn' })
    expect(readThemePreference()).toEqual({ mode: 'temporary', name: 'dawn' })
    saveThemePreference({ mode: 'pinned', name: 'night' })
    expect(sessionStorage.getItem('blog-time-theme')).toBeNull()
    expect(readThemePreference()).toEqual({ mode: 'pinned', name: 'night' })
    saveThemePreference({ mode: 'auto', name: null })
    expect(readThemePreference()).toEqual({ mode: 'auto', name: null })
  })

  it('keeps temporary selection usable if persistent storage is blocked', () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } })
    vi.stubGlobal('sessionStorage', storage())
    saveThemePreference({ mode: 'temporary', name: 'noon' })
    expect(saveThemePreference({ mode: 'pinned', name: 'night' })).toBe(false)
    expect(readThemePreference()).toEqual({ mode: 'temporary', name: 'noon' })
  })
})
