import type { StockLine } from '@/api/types'

export const noPlaceName = 'No location'

export function placeName(location: string): string {
  return location || noPlaceName
}

/** Such as `Main Bin 6, Shield Kit 3`. */
export function stockBreakdown(stock: StockLine[]): string {
  return stock.map((line) => `${placeName(line.location)} ${line.quantity}`).join(', ')
}
