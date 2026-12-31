import type { Category } from '@/api/types'

/** The search, category, open drawer and page of the components list, as they appear in its address. */
export interface ComponentListSearch {
  q?: string
  category?: Category
  /** The drawer that is open. An empty string is the one for parts with no location. */
  place?: string
  page?: number
}

let lastSearch: ComponentListSearch = {}

/** Notes where the components list is, so that leaving a component can return to the same place. */
export function rememberComponentListSearch(search: ComponentListSearch) {
  lastSearch = search
}

/**
 * Where the components list was last seen. Empty, meaning the start of the whole list, until the
 * list has been opened. It is not kept across a reload of the page.
 */
export function lastComponentListSearch(): ComponentListSearch {
  return lastSearch
}
