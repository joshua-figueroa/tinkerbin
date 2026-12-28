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
  const color = categoryBandColor(category)
  // The white `other` band sits on a near-white surface, so it needs a firmer edge on both sides
  // to read as a band at all. The coloured bands only need a hairline.
  const edge = color === '#FFFFFF'
    ? 'inset -1px 0 0 rgba(22,32,28,.42), inset 1px 0 0 rgba(22,32,28,.42)'
    : 'inset -1px 0 0 rgba(22,32,28,.18)'
  return (
    <span
      aria-hidden="true"
      className={cn('block w-1.5 flex-none self-stretch', className)}
      style={{ backgroundColor: color, boxShadow: edge }}
    />
  )
}
