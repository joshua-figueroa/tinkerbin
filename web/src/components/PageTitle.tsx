import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface PageTitleProps {
  children: ReactNode
  className?: string
}

/** The page heading: Archivo at weight 750 and 112% width, 30px (25px on phones). */
export function PageTitle({ children, className }: PageTitleProps) {
  return (
    <h1
      className={cn(
        'text-[25px] leading-[1.1] font-[750] tracking-[-0.025em] wrap-break-word font-stretch-[112%] sm:text-[30px]',
        className,
      )}
    >
      {children}
    </h1>
  )
}
