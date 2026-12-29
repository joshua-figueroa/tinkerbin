import { useSyncExternalStore } from 'react'

export type Theme = 'light' | 'dark'

/**
 * Where the chosen theme is kept: this browser only. The inline script in index.html reads the
 * same key before the page first paints, so keep the two in step.
 */
export const themeStorageKey = 'tinkerbin-theme'

/** The browser's address-bar colour for each theme: the bench mat. */
const themeColors: Record<Theme, string> = { light: '#E6EBE8', dark: '#0A0A0A' }

const systemDarkQuery = '(prefers-color-scheme: dark)'

function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark'
}

/** The theme picked with the switcher, or null if it has never been used. */
function chosenTheme(): Theme | null {
  try {
    const stored = window.localStorage.getItem(themeStorageKey)
    return isTheme(stored) ? stored : null
  } catch {
    // Storage can be blocked, in a private window for one. The theme then follows the system.
    return null
  }
}

function systemTheme(): Theme {
  // Older browsers and the test environment have no matchMedia.
  return typeof window.matchMedia === 'function' && window.matchMedia(systemDarkQuery).matches ? 'dark' : 'light'
}

/** The theme to show: the one chosen here, or else the operating system's. */
export function currentTheme(): Theme {
  return chosenTheme() ?? systemTheme()
}

/** Puts the current theme on the page. */
export function applyTheme(): void {
  const theme = currentTheme()
  document.documentElement.classList.toggle('dark', theme === 'dark')
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColors[theme])
}

const listeners = new Set<() => void>()

function themeChanged(): void {
  applyTheme()
  for (const listener of listeners) listener()
}

/** Chooses a theme and remembers it in this browser. */
export function chooseTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(themeStorageKey, theme)
  } catch {
    // Without storage the choice lasts until the page is reloaded.
    document.documentElement.classList.toggle('dark', theme === 'dark')
    for (const listener of listeners) listener()
    return
  }
  themeChanged()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  // Follows the operating system while nothing is chosen, and a choice made in another tab.
  const systemDark = typeof window.matchMedia === 'function' ? window.matchMedia(systemDarkQuery) : null
  systemDark?.addEventListener('change', themeChanged)
  window.addEventListener('storage', themeChanged)
  return () => {
    listeners.delete(listener)
    systemDark?.removeEventListener('change', themeChanged)
    window.removeEventListener('storage', themeChanged)
  }
}

function shownTheme(): Theme {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

/** The theme on the page now. Re-renders when it changes. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, shownTheme)
}
