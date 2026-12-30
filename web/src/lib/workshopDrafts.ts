import { useEffect, useRef } from 'react'

interface Draft {
  save?: () => Promise<void>
  discard: () => void
}

const drafts = new Set<() => Draft>()

export function workshopDrafts() { return [...drafts].map((read) => read()) }

export function useWorkshopDraft(dirty: boolean, draft: Draft) {
  const latest = useRef(draft)
  latest.current = draft
  useEffect(() => {
    if (!dirty) return
    const read = () => latest.current
    drafts.add(read)
    return () => { drafts.delete(read) }
  }, [dirty])
}
