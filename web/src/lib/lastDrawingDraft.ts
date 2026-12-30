import type { QueryClient } from '@tanstack/react-query'
import type { FritzingDrawingDraft } from '@/api/types'

export const lastDrawingDraftKey = ['drawing-draft-last-result']

/** The last result, kept while the app is open so that closing the dialog by accident doesn't lose it. */
export interface LastDrawingDraft {
  /** The component's name when the result was made, which says whose result it is. */
  forName: string
  name: string
  notes: string
  published?: FritzingDrawingDraft
  draft?: FritzingDrawingDraft
}

export function lastDrawingDraftFor(queryClient: QueryClient, componentName: string): LastDrawingDraft | undefined {
  const last = queryClient.getQueryData<LastDrawingDraft>(lastDrawingDraftKey)
  return last?.forName === componentName ? last : undefined
}

export function hasLastDrawingDraft(queryClient: QueryClient, componentName: string): boolean {
  return lastDrawingDraftFor(queryClient, componentName) !== undefined
}
