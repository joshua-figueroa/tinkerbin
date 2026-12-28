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

export type IdeasProvider = 'anthropic' | 'openai' | 'gemini' | 'fake'

export type IdeasStatus =
  | { available: false; provider?: IdeasProvider; missing_setting: string }
  | { available: true; provider: IdeasProvider; has_stock: boolean }

export interface IdeasInput {
  mood?: string
  max_extra_parts: 0 | 1 | 2
}

export interface ProjectIdea {
  title: string
  description: string
  difficulty: 'beginner' | 'intermediate' | 'advanced'
  owned_parts: { component_id: string; name: string; category: Category; quantity: number }[]
  purchases: { name: string; quantity: number }[]
}

export interface IdeasResult {
  ideas: ProjectIdea[]
  inventory_limited: boolean
}
