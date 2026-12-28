import { cn } from '@/lib/utils'
import { ResistorLoader } from '@/components/ResistorLoader'

interface LoadingStatusProps {
  label: string
  className?: string
  size?: 'inline' | 'standard' | 'hero'
}

/** The shared animated loading indicator, paired with text that says what is waiting. */
export function LoadingStatus({ label, className, size = 'standard' }: LoadingStatusProps) {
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
