import { useBlocker } from '@tanstack/react-router'
import { useCallback, useEffect, useRef } from 'react'

/**
 * Asks before leaving the page while there are unsaved changes: on in-app navigation and when the
 * tab is closed or reloaded. Returns a function that lets the next navigation through unasked,
 * for when the page itself navigates away (after deleting what was being edited, say).
 */
export function useUnsavedChangesWarning(hasUnsavedChanges: boolean): () => void {
  const allowNext = useRef(false)

  useBlocker({
    shouldBlockFn: ({ current, next }) => {
      if (allowNext.current) return false
      // Only the search changed, as when switching project tabs: the page and its edits stay.
      if (current.pathname === next.pathname) return false
      return !window.confirm('You have unsaved changes. Leave without saving them?')
    },
    // The listener below handles tab close, so it behaves the same with every history type.
    enableBeforeUnload: false,
    disabled: !hasUnsavedChanges,
  })

  useEffect(() => {
    if (!hasUnsavedChanges) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [hasUnsavedChanges])

  return useCallback(() => { allowNext.current = true }, [])
}
