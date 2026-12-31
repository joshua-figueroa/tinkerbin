import { useState } from 'react'

export type ComponentListView = 'list' | 'icons' | 'drawers'

/** Where the chosen view is kept: this browser only, like the theme. */
export const componentListViewStorageKey = 'tinkerbin-component-view'

export function isComponentListView(value: unknown): value is ComponentListView {
  return value === 'list' || value === 'icons' || value === 'drawers'
}

function storedView(): ComponentListView {
  try {
    const stored = window.localStorage.getItem(componentListViewStorageKey)
    return isComponentListView(stored) ? stored : 'list'
  } catch {
    // Storage can be blocked, in a private window for one.
    return 'list'
  }
}

/** How the components page shows its parts, and a function that changes and remembers it. */
export function useComponentListView(): [ComponentListView, (view: ComponentListView) => void] {
  const [view, setView] = useState(storedView)

  function chooseView(nextView: ComponentListView) {
    setView(nextView)
    try {
      window.localStorage.setItem(componentListViewStorageKey, nextView)
    } catch {
      // Without storage the choice lasts until the page is left.
    }
  }

  return [view, chooseView]
}
