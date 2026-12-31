import { acceptWorkshopResponse, captureWorkshop, clientHeader, combineWorkshopSignal, hostedAI, noteWorkshopVisit, revalidateWorkshop, workshopHeader, workshopState } from './workshopState'
import type {
  AIProvider,
  AISettingsInput,
  AddToInventoryInput,
  AIDraft,
  Category,
  Component,
  ComponentDetails,
  ComponentDrawing,
  ComponentInput,
  ComponentPage,
  ComponentProjectUse,
  FritzingPartDrawing,
  FritzingPartFile,
  FritzingPartSearch,
  FritzingDrawingDraft,
  FritzingDrawingDraftInput,
  DrawingDraftStatus,
  IdeaHistoryPage,
  IdeasInput,
  IdeasResult,
  IdeasStatus,
  NewProjectInput,
  NewProjectPartInput,
  Project,
  ProjectDraftPreview,
  ProjectDetailsInput,
  ProjectSummary,
  Settings,
  ShortPart,
  SizedDrawing,
} from './types'

interface ErrorBody {
  error?: {
    code?: unknown
    message?: unknown
    fields?: unknown
    details?: unknown
  }
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly fields: Record<string, string>
  /** A structured list some errors carry, such as the parts that are short. */
  readonly details: unknown

  constructor(status: number, code: string, message: string, fields: Record<string, string> = {}, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.fields = fields
    this.details = details
  }
}

export async function apiFailure(response: Response): Promise<ApiError> {
  const body = await response.json().catch(() => null) as ErrorBody | null
  const error = body?.error
  const fields: Record<string, string> = {}
  if (error?.fields && typeof error.fields === 'object' && !Array.isArray(error.fields)) {
    for (const [field, value] of Object.entries(error.fields as Record<string, unknown>)) {
      if (typeof value === 'string') fields[field] = value
    }
  }
  return new ApiError(
    response.status,
    typeof error?.code === 'string' ? error.code : 'internal',
    typeof error?.message === 'string' ? error.message : 'The request failed',
    fields,
    error?.details,
  )
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const start = captureWorkshop()
  const mutation = init.method !== undefined && init.method !== 'GET'
  const headers = new Headers(init.headers)
  if (start.scope) headers.set(workshopHeader, start.scope)
  if (mutation) headers.set(clientHeader, '1')
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  if (start.current?.mode === 'hosted' && init.method === 'POST' &&
    (path === '/api/ideas/generate' || /^\/api\/projects\/[^/]+\/draft$/.test(path))) {
    const ai = hostedAI()
    if (!ai.key || !ai.provider) throw new ApiError(422, 'ai_not_configured', 'Enter your API key in Settings')
    headers.set('X-Tinkerbin-AI-Key', ai.key)
    headers.set('X-Tinkerbin-AI-Provider', ai.provider)
    if (ai.model) headers.set('X-Tinkerbin-AI-Model', ai.model)
  }
  const response = await fetch(path, {
    ...init, headers, credentials: 'same-origin', redirect: 'error',
    signal: start.current ? combineWorkshopSignal(start.signal, init.signal) : init.signal,
  })
  if (!response.ok) {
    const error = await apiFailure(response)
    if (error.code === 'workshop_changed' || error.code === 'workshop_unavailable') revalidateWorkshop()
    throw error
  }
  const data = response.status === 204 ? undefined : await response.json() as T
  const sharedLibrary = /^\/api\/fritzing\/(?:parts|part)(?:\?|$)/.test(path)
  if (!acceptWorkshopResponse(start, response) ||
    (start.current?.mode === 'hosted' && start.scope && !sharedLibrary && response.headers.get(workshopHeader) !== start.scope)) {
    revalidateWorkshop()
    throw new ApiError(409, 'workshop_changed', 'The workshop changed before this request finished')
  }
  if (mutation && start.current?.mode === 'hosted') noteWorkshopVisit(start.scope)
  return data as T
}

export async function listComponents(filter: { q?: string; category?: Category } = {}): Promise<Component[]> {
  const params = new URLSearchParams()
  if (filter.q) params.set('q', filter.q)
  if (filter.category) params.set('category', filter.category)
  const query = params.toString()
  const result = await request<{ components: Component[] }>(`/api/components${query ? `?${query}` : ''}`)
  return result.components
}

export function listComponentPage(filter: {
  q?: string
  category?: Category
  /** One place to look in. An empty string is the pieces with no place written down. */
  place?: string
  page: number
  pageSize: number
}): Promise<ComponentPage> {
  const params = new URLSearchParams()
  if (filter.q) params.set('q', filter.q)
  if (filter.category) params.set('category', filter.category)
  if (filter.place !== undefined) params.set('place', filter.place)
  params.set('page', String(filter.page))
  params.set('page_size', String(filter.pageSize))
  return request<ComponentPage>(`/api/components?${params.toString()}`)
}

export function getComponent(id: string): Promise<Component> {
  return request<Component>(`/api/components/${encodeURIComponent(id)}`)
}

export function createComponent(input: ComponentInput): Promise<Component> {
  return request<Component>('/api/components', { method: 'POST', body: JSON.stringify(input) })
}

export function updateComponent(id: string, details: ComponentDetails): Promise<Component> {
  return request<Component>(`/api/components/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(details),
  })
}

export async function deleteComponent(id: string): Promise<void> {
  await request<void>(`/api/components/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function listComponentDrawings(): Promise<ComponentDrawing[]> {
  const result = await request<{ drawings: ComponentDrawing[] }>('/api/component-drawings')
  return result.drawings
}

/** The address of a component's picture. It changes with the drawing, so an old one is never shown. */
export function componentDrawingImageUrl(drawing: ComponentDrawing): string {
  const query = new URLSearchParams({ v: drawing.created_at })
  const scope = workshopState()?.scope
  if (scope) query.set('scope', scope)
  return `/api/components/${encodeURIComponent(drawing.component_id)}/drawing/image?${query}`
}

export function searchFritzingParts(query: string): Promise<FritzingPartSearch> {
  return request<FritzingPartSearch>(`/api/fritzing/parts?${new URLSearchParams({ q: query }).toString()}`)
}

export function getFritzingPart(partId: string): Promise<FritzingPartDrawing> {
  return request<FritzingPartDrawing>(`/api/fritzing/part?${new URLSearchParams({ id: partId }).toString()}`)
}

export function fritzingPartImageUrl(partId: string): string {
  return `/api/fritzing/part/image?${new URLSearchParams({ id: partId }).toString()}`
}

/** Reads a .fzpz file without saving it. */
export function previewFritzingPartFile(file: Blob): Promise<FritzingPartFile> {
  return request<FritzingPartFile>('/api/fritzing/part-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/zip' },
    body: file,
  })
}

export function getDrawingDraftStatus(): Promise<DrawingDraftStatus> {
  return request<DrawingDraftStatus>('/api/fritzing/drawing-draft-status')
}

export function createDrawingDraft(input: FritzingDrawingDraftInput, signal: AbortSignal): Promise<FritzingDrawingDraft> {
  return request<FritzingDrawingDraft>('/api/fritzing/drawing-drafts', {
    method: 'POST',
    body: JSON.stringify(input),
    signal,
  })
}

export function resizeDrawingDraft(archive: string, widthMm: number, heightMm: number): Promise<SizedDrawing> {
  return request<SizedDrawing>('/api/fritzing/drawing-drafts/size', {
    method: 'POST',
    body: JSON.stringify({ archive, width_mm: widthMm, height_mm: heightMm }),
  })
}

export function applyCustomDrawing(componentId: string, archive: string, sourceNotes: string): Promise<ComponentDrawing> {
  return applyReviewedDrawing(componentId, 'generated', archive, sourceNotes)
}

function applyReviewedDrawing(componentId: string, source: 'upload' | 'generated', archive: string, sourceNotes: string): Promise<ComponentDrawing> {
  return request<ComponentDrawing>(`/api/components/${encodeURIComponent(componentId)}/drawing/custom`, {
    method: 'POST',
    body: JSON.stringify({ archive, source, source_notes: sourceNotes }),
  })
}

export async function applyUploadedPartFile(componentId: string, file: Blob, sourceNotes: string): Promise<ComponentDrawing> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return applyReviewedDrawing(componentId, 'upload', btoa(binary), sourceNotes)
}

export function drawComponentAsFritzingPart(componentId: string, partId: string): Promise<ComponentDrawing> {
  return request<ComponentDrawing>(`/api/components/${encodeURIComponent(componentId)}/drawing`, {
    method: 'PUT',
    body: JSON.stringify({ library_part_id: partId }),
  })
}

export function importComponentDrawing(componentId: string, file: Blob): Promise<ComponentDrawing> {
  return request<ComponentDrawing>(`/api/components/${encodeURIComponent(componentId)}/drawing`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/zip' },
    body: file,
  })
}

export async function removeComponentDrawing(componentId: string): Promise<void> {
  await request<void>(`/api/components/${encodeURIComponent(componentId)}/drawing`, { method: 'DELETE' })
}

/** Adding to a place the component isn't in yet starts it. */
export function adjustQuantity(id: string, location: string, delta: number): Promise<Component> {
  return request<Component>(`/api/components/${encodeURIComponent(id)}/quantity-adjustments`, {
    method: 'POST',
    body: JSON.stringify({ location, delta }),
  })
}

/** A place holding nothing is renamed instead, and `quantity` is ignored. */
export function moveStock(id: string, move: { from: string; to: string; quantity: number }): Promise<Component> {
  return request<Component>(`/api/components/${encodeURIComponent(id)}/stock-moves`, {
    method: 'POST',
    body: JSON.stringify(move),
  })
}

export async function listCategories(): Promise<Category[]> {
  const result = await request<{ categories: Category[] }>('/api/categories')
  return result.categories
}

export function getSettings(): Promise<Settings> {
  return request<Settings>('/api/settings')
}

export function saveAISettings(input: AISettingsInput): Promise<Settings> {
  return request<Settings>('/api/settings/ai', { method: 'PUT', body: JSON.stringify(input) })
}

export function removeAIProviderKey(provider: AIProvider): Promise<Settings> {
  return request<Settings>(`/api/settings/ai/providers/${encodeURIComponent(provider)}/key`, { method: 'DELETE' })
}

export async function getIdeasStatus(signal?: AbortSignal): Promise<IdeasStatus> {
  const status = await request<IdeasStatus & { has_stock?: boolean }>('/api/ideas/status', { signal })
  if (workshopState()?.mode !== 'hosted') return status
  const { provider, key } = hostedAI()
  if (!provider) return { available: false, missing_setting: 'provider' }
  if (!key) return { available: false, missing_setting: 'api_key', provider }
  return { available: true, provider, has_stock: status.has_stock ?? false }
}

export function getIdeaHistory(before?: string, signal?: AbortSignal): Promise<IdeaHistoryPage> {
  const query = before === undefined ? '' : `?before=${encodeURIComponent(before)}`
  return request<IdeaHistoryPage>(`/api/ideas/history${query}`, { signal })
}

export function deleteIdea(generationId: string, ideaId: string): Promise<void> {
  return request<void>(`/api/ideas/history/${encodeURIComponent(generationId)}/ideas/${encodeURIComponent(ideaId)}`, { method: 'DELETE' })
}

export function generateIdeas(input: IdeasInput, signal?: AbortSignal): Promise<IdeasResult> {
  return request<IdeasResult>('/api/ideas/generate', {
    method: 'POST',
    body: JSON.stringify(input),
    signal,
  })
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const result = await request<{ projects: ProjectSummary[] }>('/api/projects')
  return result.projects
}

function projectPath(id: string, rest = ''): string {
  return `/api/projects/${encodeURIComponent(id)}${rest}`
}

export function getProject(id: string): Promise<Project> {
  return request<Project>(projectPath(id))
}

export async function getProjectDraftPreview(id: string, signal?: AbortSignal): Promise<ProjectDraftPreview> {
  const preview = await request<ProjectDraftPreview>(projectPath(id, '/draft-preview'), { signal })
  if (workshopState()?.mode !== 'hosted') return preview
  const { provider, key } = hostedAI()
  return { ...preview, provider: provider || undefined, available: Boolean(provider && key),
    missing_setting: provider ? (key ? undefined : 'api_key') : 'provider' }
}

export function generateProjectDraft(id: string, signal?: AbortSignal): Promise<AIDraft> {
  return request<AIDraft>(projectPath(id, '/draft'), { method: 'POST', signal })
}

export function createProject(input: NewProjectInput): Promise<Project> {
  return request<Project>('/api/projects', { method: 'POST', body: JSON.stringify(input) })
}

export function updateProject(id: string, version: number, input: ProjectDetailsInput): Promise<Project> {
  return request<Project>(projectPath(id), { method: 'PUT', body: JSON.stringify({ ...input, version }) })
}

/** `returnParts` must be given for a project that holds parts; the server refuses otherwise. */
export async function deleteProject(id: string, returnParts?: boolean): Promise<void> {
  const query = returnParts === undefined ? '' : `?return_parts=${returnParts}`
  await request<void>(projectPath(id, query), { method: 'DELETE' })
}

export function addProjectPart(id: string, version: number, input: NewProjectPartInput): Promise<Project> {
  return request<Project>(projectPath(id, '/parts'), { method: 'POST', body: JSON.stringify({ ...input, version }) })
}

export function changeProjectPart(id: string, version: number, partId: string, change: { quantity: number; name?: string }): Promise<Project> {
  return request<Project>(projectPath(id, `/parts/${encodeURIComponent(partId)}`), {
    method: 'PUT',
    body: JSON.stringify({ ...change, version }),
  })
}

export function removeProjectPart(id: string, version: number, partId: string): Promise<Project> {
  return request<Project>(projectPath(id, `/parts/${encodeURIComponent(partId)}?version=${version}`), { method: 'DELETE' })
}

export function addProjectPartToInventory(id: string, version: number, partId: string, input: AddToInventoryInput): Promise<Project> {
  return request<Project>(projectPath(id, `/parts/${encodeURIComponent(partId)}/add-to-inventory`), {
    method: 'POST',
    body: JSON.stringify({ ...input, version }),
  })
}

/** Saves the wiring diagram as diagram.json text. Null removes the diagram. */
export function saveProjectDiagram(id: string, version: number, diagram: string | null, fromAiDraft: boolean): Promise<Project> {
  return request<Project>(projectPath(id, '/diagram'), {
    method: 'PUT',
    body: JSON.stringify({ diagram, from_ai_draft: fromAiDraft, version }),
  })
}

export function saveProjectCode(id: string, version: number, folder: { files: { path: string; content: string }[]; main_path: string }, fromAiDraft: boolean): Promise<Project> {
  return request<Project>(projectPath(id, '/code'), {
    method: 'PUT',
    body: JSON.stringify({ ...folder, from_ai_draft: fromAiDraft, version }),
  })
}

export interface DiagramProblem {
  /** Where in the diagram, such as `parts[2].id`. Empty for the diagram as a whole. */
  path: string
  message: string
}

/** The problems the server found in a diagram it refused to save. */
export function diagramProblemsFrom(error: unknown): DiagramProblem[] {
  if (!(error instanceof ApiError) || error.code !== 'invalid_diagram') return []
  const details = error.details
  if (typeof details !== 'object' || details === null || !('problems' in details) || !Array.isArray(details.problems)) return []
  const problems: DiagramProblem[] = []
  for (const problem of details.problems as unknown[]) {
    if (typeof problem !== 'object' || problem === null) continue
    const { path, message } = problem as { path?: unknown; message?: unknown }
    if (typeof message === 'string') problems.push({ path: typeof path === 'string' ? path : '', message })
  }
  return problems
}

export function takeProjectParts(id: string, version: number): Promise<Project> {
  return request<Project>(projectPath(id, '/take-parts'), { method: 'POST', body: JSON.stringify({ version }) })
}

export function returnProjectParts(id: string, version: number): Promise<Project> {
  return request<Project>(projectPath(id, '/return-parts'), { method: 'POST', body: JSON.stringify({ version }) })
}

export async function listComponentProjects(componentId: string): Promise<ComponentProjectUse[]> {
  const result = await request<{ projects: ComponentProjectUse[] }>(`/api/components/${encodeURIComponent(componentId)}/projects`)
  return result.projects
}

/** The short parts carried by an `insufficient_stock` error, or an empty list for any other error. */
export function shortPartsFrom(error: unknown): ShortPart[] {
  if (!(error instanceof ApiError) || error.code !== 'insufficient_stock') return []
  const details = error.details as { short_parts?: unknown } | null | undefined
  return Array.isArray(details?.short_parts) ? details.short_parts as ShortPart[] : []
}

/** True when the server refused a write because the project had changed since this screen loaded it. */
export function isProjectChanged(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'project_changed'
}
