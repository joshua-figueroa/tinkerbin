import { isCategory } from '@/api/types'
import type { Category } from '@/api/types'

// The ten categories map, in order, to the ten resistor colour-code digits (black = 0 … white = 9).
const bandColorByCategory: Record<Category, string> = {
  microcontroller: '#1B1B1B',
  sensor: '#7A4A21',
  actuator: '#C8372D',
  display: '#E8791C',
  communication: '#EFC71D',
  power: '#2E8B4E',
  passive: '#2B5FB8',
  module: '#7B4BA8',
  tool: '#8A9390',
  other: '#FFFFFF',
}

/** Returns the band colour for a category. A category this build does not know gets the `other` band. */
export function categoryBandColor(category: string): string {
  return isCategory(category) ? bandColorByCategory[category] : bandColorByCategory.other
}
