import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { ResistorLoader } from '@/components/ResistorLoader'

interface LoadingStatusProps {
  label: string
  className?: string
  size?: 'inline' | 'standard' | 'hero'
  /** What to show until the wait has lasted long enough to mention, such as a button's usual label. */
  instead?: ReactNode
}

// Most saves on a home server finish well inside this, and showing them would only make the page flicker.
const millisecondsBeforeShowing = 250

function useWaitedLongEnough(): boolean {
  const [waitedLongEnough, setWaitedLongEnough] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setWaitedLongEnough(true), millisecondsBeforeShowing)
    return () => clearTimeout(timer)
  }, [])
  return waitedLongEnough
}

/**
 * The shared animated loading indicator, paired with text that says what is waiting. A wait that
 * is over in a moment never shows it, but a screen reader is told straight away.
 */
export function LoadingStatus({ label, className, size = 'standard', instead }: LoadingStatusProps) {
  const waitedLongEnough = useWaitedLongEnough()

  if (!waitedLongEnough) {
    return (
      <>
        {instead !== undefined && <span aria-hidden="true">{instead}</span>}
        <span role="status" className="sr-only">{label}</span>
      </>
    )
  }

  if (size === 'inline') {
    return (
      <span role="status" className={cn('inline-flex items-center gap-1.5', className)}>
        <ResistorLoader className="h-3 w-10" />
        <span>{label}</span>
      </span>
    )
  }

  if (size === 'hero') {
    return (
      <div role="status" className={cn('flex flex-col items-center gap-3 text-muted-foreground', className)}>
        <ResistorLoader />
        <span>{label}</span>
      </div>
    )
  }

  return (
    <div role="status" className={cn('flex items-center gap-2 text-muted-foreground', className)}>
      <ResistorLoader className="h-6 w-21" />
      <span>{label}</span>
    </div>
  )
}
