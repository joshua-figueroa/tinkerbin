import { useBlocker } from '@tanstack/react-router'
import { useCallback, useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'

interface UnsavedChangesWarning {
  /** Lets the next navigation through unasked, for when the page itself navigates away (after deleting what was being edited, say). */
  allowLeaving: () => void
  /** The dialog that asks. Render it anywhere on the page. */
  leaveDialog: ReactNode
}

/**
 * Asks before leaving the page while there are unsaved changes. In-app navigation gets the app's
 * own dialog. Closing or reloading the tab gets the browser's, which is the only one allowed there.
 */
export function useUnsavedChangesWarning(hasUnsavedChanges: boolean): UnsavedChangesWarning {
  const allowNext = useRef(false)

  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => {
      if (allowNext.current) return false
      // Only the search changed, as when switching project tabs: the page and its edits stay.
      return current.pathname !== next.pathname
    },
    // The listener below handles tab close, so it behaves the same with every history type.
    enableBeforeUnload: false,
    disabled: !hasUnsavedChanges,
    withResolver: true,
  })

  useEffect(() => {
    if (!hasUnsavedChanges) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [hasUnsavedChanges])

  const leaveDialog = (
    <ConfirmDialog
      open={blocker.status === 'blocked'}
      title="Leave without saving?"
      description="You have unsaved changes on this page. Leaving throws them away."
      confirmLabel="Leave without saving"
      cancelLabel="Stay here"
      destructive
      onCancel={() => blocker.reset?.()}
      onConfirm={() => blocker.proceed?.()}
    />
  )

  return { allowLeaving: useCallback(() => { allowNext.current = true }, []), leaveDialog }
}
