import { useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'

const timing: KeyframeAnimationOptions = { duration: 200, easing: 'ease-out' }

// The reduced motion rule in index.css does not reach animations started from script.
function canAnimate(): boolean {
  return typeof window.matchMedia === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Fades in rows that were added and slides the others to their new place. Rows are the elements
 * inside `container` with a `data-row`, and `container` must be their offset parent.
 */
export function useRowMotion(container: RefObject<HTMLElement | null>, rowKeys: string) {
  const previous = useRef<{ rowKeys: string; tops: Map<string, number> } | null>(null)

  // Measures after every render, because a row can also change height while the list stays the same.
  useLayoutEffect(() => {
    const rows = [...(container.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])]
    const tops = new Map(rows.map((row) => [row.dataset.row ?? '', row.offsetTop]))
    const before = previous.current
    previous.current = { rowKeys, tops }
    if (!before || before.rowKeys === rowKeys || !canAnimate()) return

    for (const row of rows) {
      const oldTop = before.tops.get(row.dataset.row ?? '')
      if (oldTop === undefined) row.animate({ opacity: [0, 1] }, timing)
      else if (oldTop !== row.offsetTop) row.animate({ transform: [`translateY(${oldTop - row.offsetTop}px)`, 'none'] }, timing)
    }
  })
}
