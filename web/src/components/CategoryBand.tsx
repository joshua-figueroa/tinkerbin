import { cn } from '@/lib/utils'
import { categoryBandColor } from '@/lib/categoryBands'

interface CategoryBandProps {
  category: string
  className?: string
}

/**
 * The resistor colour band for a category. Decorative: it always sits next to the category name
 * or in a row that shows it, so colour is never the only signal.
 */
export function CategoryBand({ category, className }: CategoryBandProps) {
  return (
    <span
      aria-hidden="true"
      className={cn('block w-1.5 flex-none self-stretch', className)}
      style={{
        backgroundColor: categoryBandColor(category),
        // The inset edge keeps the white `other` band visible against the paper surface.
        boxShadow: 'inset -1px 0 0 rgba(22,32,28,.18)',
      }}
    />
  )
}
