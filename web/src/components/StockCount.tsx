import { cn } from '@/lib/utils'

interface StockCountProps {
  quantity: number
  /** Added to the amber marker that a part with no stock gets. */
  emptyClassName?: string
}

export function StockCount({ quantity, emptyClassName }: StockCountProps) {
  if (quantity > 0) return quantity
  return (
    <span className={cn('inline-block rounded-[2px] border-b-2 border-warning bg-warning-surface px-1.5 pt-px', emptyClassName)}>
      0<span className="sr-only">, out of stock</span>
    </span>
  )
}
