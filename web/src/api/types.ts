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

/** One page of the inventory list, with totals that cover every match rather than just this page. */
export interface ComponentPage {
  components: Component[]
  total_kinds: number
  total_pieces: number
  /** How many of the search's matches are in each category, whichever category is selected. */
  kinds_by_category: Partial<Record<Category, number>>
  /** Every place, fullest first, with how many of the matches are kept there, whichever place is selected. */
  kinds_by_place: PlaceCount[]
}

export interface PlaceCount {
  /** Empty for the pieces with no place written down. */
  location: string
  kinds: number
}

export interface Component {
  id: string
  name: string
  category: Category
  manufacturer: string
  part_number: string
  quantity: number
  /** At least one place, fullest first. A place holding nothing is only ever the last one left. */
  stock: StockLine[]
  specs: Record<string, unknown>
  notes: string
  created_at: string
  updated_at: string
}

/** An empty `location` is stock with no place written down. */
export interface StockLine {
  location: string
  quantity: number
}

export interface ComponentInput {
  name: string
  category: Category
  manufacturer: string
  part_number: string
  /** What a new component starts with, one line for each place. */
  stock: StockLine[]
  specs: Record<string, unknown>
  notes: string
}

/** What saving a component's details sends. Stock is left out: it moves only through the stock panel and projects. */
export type ComponentDetails = Omit<ComponentInput, 'stock'>

export function isCategory(value: unknown): value is Category {
  return typeof value === 'string' && categoryValues.some((category) => category === value)
}

export type AIProvider = 'anthropic' | 'openai' | 'gemini'

/** The saved AI settings. Keys arrive masked, never whole. */
export interface AISettings {
  /** Empty while AI features are off. */
  provider: AIProvider | ''
  providers: AIProviderSettings[]
}

export interface AIProviderModels {
  id: AIProvider
  /** From the lowest-cost model, which is the default, to the most capable. */
  models: string[]
}

export interface AIProviderSettings extends AIProviderModels {
  /** Such as `••••••••wxyz`. Empty when no key is saved. */
  masked_key: string
  /** Empty when the default model is used. */
  model: string
}

export interface Settings {
  ai: AISettings
  about: { version: string; copyright: string; licence: string; source_url: string }
}

/** An empty `api_key` keeps the saved one. */
export interface AISettingsInput {
  provider: AIProvider | ''
  api_key: string
  model: string
}

export type IdeasStatus =
  | { available: false; missing_setting: 'provider' }
  | { available: false; missing_setting: 'api_key'; provider: AIProvider }
  | { available: true; provider: AIProvider; has_stock: boolean }

export type DrawingDraftStatus =
  | { available: false; missing_setting: 'provider' }
  | { available: false; missing_setting: 'api_key'; provider: AIProvider }
  /** Without `web_research` the provider can only use what the user supplies. */
  | { available: true; provider: AIProvider; web_research: boolean }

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

export interface StoredIdea extends ProjectIdea {
  id: string
}

export interface IdeaGeneration extends IdeasResult {
  ideas: StoredIdea[]
  id: string
  created_at: string
}

export interface IdeaHistoryPage {
  generations: IdeaGeneration[]
  next_cursor?: string
}

export const projectStatusValues = ['planned', 'building', 'finished'] as const
export type ProjectStatus = (typeof projectStatusValues)[number]

/** Empty for a project that was started blank. */
export type ProjectDifficulty = '' | 'beginner' | 'intermediate' | 'advanced'

/** One line of a parts list. `component_id`, `category` and `in_stock` are null for a part to buy. */
export interface ProjectPart {
  id: string
  component_id: string | null
  name: string
  category: Category | null
  quantity_needed: number
  /** How many this project currently holds from stock. */
  quantity_taken: number
  taken_from: StockLine[]
  in_stock: number | null
  short: number
}

export interface Project {
  id: string
  title: string
  description: string
  difficulty: ProjectDifficulty
  status: ProjectStatus
  notes: string
  /** The wiring diagram as Wokwi diagram.json text, exactly as it was saved. Null when there is none. */
  diagram: string | null
  /** At most one file is the main one, and it is at the top level. */
  files: { path: string; content: string; is_main: boolean }[]
  /** True while the saved wiring or code came from an AI draft. */
  wiring_from_ai_draft: boolean
  code_from_ai_draft: boolean
  /** Sent back with every write. The server refuses a write that carries an older version. */
  version: number
  parts: ProjectPart[]
  created_at: string
  updated_at: string
}

export interface ProjectSummary {
  id: string
  title: string
  difficulty: ProjectDifficulty
  status: ProjectStatus
  part_count: number
  holds_parts: boolean
  updated_at: string
}

/** The exact project fields shown before requesting an AI wiring and code draft. */
export interface ProjectDraftPreview {
  available: boolean
  provider?: AIProvider
  missing_setting?: 'provider' | 'api_key'
  project: {
    title: string
    description: string
    difficulty: ProjectDifficulty
    parts: { ref: string; name: string; category: string; part_number: string; quantity: number; pins?: string[] }[]
  }
}

export interface AIDraft {
  diagram: string
  files: { path: string; content: string }[]
  /** The first file's path. */
  main_path: string
  warnings: string[]
  version: number
}

export interface NewProjectInput {
  title: string
  description?: string
  difficulty?: ProjectDifficulty
  parts?: { component_id: string; quantity: number }[]
  purchases?: { name: string; quantity: number }[]
}

export interface ProjectDetailsInput {
  title: string
  description: string
  difficulty: ProjectDifficulty
  status: ProjectStatus
  notes: string
}

/** A named connection point, in diagram pixels from its drawing's top left corner. */
export interface DrawingPin {
  name: string
  x: number
  y: number
}

/** How a component looks on wiring diagrams. The picture itself is fetched as an image. */
export interface ComponentDrawing {
  component_id: string
  title: string
  source: 'library' | 'upload' | 'generated'
  source_notes?: string
  width: number
  height: number
  pins: DrawingPin[]
  created_at: string
}

export interface FritzingPart {
  id: string
  title: string
  pin_count: number
}

export interface FritzingPartSearch {
  /** False until Fritzing's part library has been copied to the server's machine. */
  library_ready: boolean
  parts: FritzingPart[]
}

export type FritzingPartDrawing = Pick<ComponentDrawing, 'title' | 'width' | 'height' | 'pins'>

/** `svg` is the picture, base64-encoded. */
export type FritzingPartFile = FritzingPartDrawing & { svg: string }

export interface FritzingDrawingDraftInput {
  name: string
  manufacturer: string
  part_number: string
  source_notes: string
  expected_provider: AIProvider
  photo_media_type: string
  photo_base64: string
  /** Draws the part even if someone has published one. */
  ignore_existing: boolean
}

export interface WebSource {
  title: string
  url: string
}

export interface SizedDrawing extends FritzingPartFile {
  width_mm: number
  height_mm: number
  /** The whole .fzpz file, base64-encoded. */
  archive: string
}

export interface FritzingDrawingDraft extends SizedDrawing {
  /** `published` is a part someone else made, downloaded from `existing_part`. */
  kind: 'published' | 'drawn'
  size_confirmed: boolean
  unconfirmed: string[]
  sources: WebSource[]
  /** Where a published part came from or, for a drawing, one that could not be downloaded. */
  existing_part?: WebSource
  source_notes: string
}

export type NewProjectPartInput =
  | { component_id: string; quantity: number }
  | { name: string; quantity: number }

export type AddToInventoryInput =
  | { component_id: string }
  | { name: string; category: Category; quantity: number }

/** A line that could not be taken from stock. `needed` is how many were still to be taken. */
export interface ShortPart {
  part_id: string
  component_id: string
  name: string
  needed: number
  in_stock: number
  short: number
}

export interface ComponentProjectUse {
  id: string
  title: string
  holds_parts: boolean
}
