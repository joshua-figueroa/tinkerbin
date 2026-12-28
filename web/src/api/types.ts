export const categoryValues = [
  'microcontroller',
  'sensor',
  'actuator',
  'display',
  'communication',
  'power',
  'passive',
  'module',
  'tool',
  'other',
] as const

export type Category = (typeof categoryValues)[number]

export interface Component {
  id: string
  name: string
  category: Category
  manufacturer: string
  part_number: string
  quantity: number
  location: string
  specs: Record<string, unknown>
  notes: string
  created_at: string
  updated_at: string
}

export interface ComponentInput {
  name: string
  category: Category
  manufacturer: string
  part_number: string
  quantity: number
  location: string
  specs: Record<string, unknown>
  notes: string
}

export function isCategory(value: unknown): value is Category {
  return typeof value === 'string' && categoryValues.some((category) => category === value)
}
