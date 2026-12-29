import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyTheme, chooseTheme, currentTheme, themeStorageKey } from './theme'

function stubSystemTheme(dark: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: dark && query === '(prefers-color-scheme: dark)',
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  document.documentElement.classList.remove('dark')
})

describe('currentTheme', () => {
  const cases: { name: string; stored: string | null; systemDark: boolean; want: 'light' | 'dark' }[] = [
    { name: 'follows a light system when nothing is chosen', stored: null, systemDark: false, want: 'light' },
    { name: 'follows a dark system when nothing is chosen', stored: null, systemDark: true, want: 'dark' },
    { name: 'keeps a light choice on a dark system', stored: 'light', systemDark: true, want: 'light' },
    { name: 'keeps a dark choice on a light system', stored: 'dark', systemDark: false, want: 'dark' },
    { name: 'ignores a stored value it does not know', stored: 'sepia', systemDark: true, want: 'dark' },
  ]
  for (const { name, stored, systemDark, want } of cases) {
    it(name, () => {
      stubSystemTheme(systemDark)
      if (stored !== null) window.localStorage.setItem(themeStorageKey, stored)
      expect(currentTheme()).toBe(want)
    })
  }

  it('is light where the browser cannot report the system theme', () => {
    vi.stubGlobal('matchMedia', undefined)
    expect(currentTheme()).toBe('light')
  })
})

it('puts the dark class on the page for the dark theme only', () => {
  stubSystemTheme(true)
  applyTheme()
  expect(document.documentElement).toHaveClass('dark')
  chooseTheme('light')
  expect(document.documentElement).not.toHaveClass('dark')
  expect(window.localStorage.getItem(themeStorageKey)).toBe('light')
})
