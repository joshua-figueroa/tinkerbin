import type { Category, Component, ComponentInput, IdeasInput, IdeasResult, IdeasStatus } from './types'

interface ErrorBody {
  error?: {
    code?: unknown
    message?: unknown
    fields?: unknown
  }
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly fields: Record<string, string>

  constructor(status: number, code: string, message: string, fields: Record<string, string> = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.fields = fields
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const response = await fetch(path, { ...init, headers })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as ErrorBody | null
    const error = body?.error
    const fields: Record<string, string> = {}
    if (error?.fields && typeof error.fields === 'object' && !Array.isArray(error.fields)) {
      for (const [field, value] of Object.entries(error.fields as Record<string, unknown>)) {
        if (typeof value === 'string') fields[field] = value
      }
    }
    throw new ApiError(
      response.status,
      typeof error?.code === 'string' ? error.code : 'internal',
      typeof error?.message === 'string' ? error.message : 'The request failed',
      fields,
    )
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export async function listComponents(filter: { q?: string; category?: Category } = {}): Promise<Component[]> {
  const params = new URLSearchParams()
  if (filter.q) params.set('q', filter.q)
  if (filter.category) params.set('category', filter.category)
  const query = params.toString()
  const result = await request<{ components: Component[] }>(`/api/components${query ? `?${query}` : ''}`)
  return result.components
}

export function getComponent(id: string): Promise<Component> {
  return request<Component>(`/api/components/${encodeURIComponent(id)}`)
}

export function createComponent(input: ComponentInput): Promise<Component> {
  return request<Component>('/api/components', { method: 'POST', body: JSON.stringify(input) })
}

export function updateComponent(id: string, input: ComponentInput): Promise<Component> {
  return request<Component>(`/api/components/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  })
}

export async function deleteComponent(id: string): Promise<void> {
  await request<void>(`/api/components/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function adjustQuantity(id: string, delta: number): Promise<Component> {
  return request<Component>(`/api/components/${encodeURIComponent(id)}/quantity-adjustments`, {
    method: 'POST',
    body: JSON.stringify({ delta }),
  })
}

export async function listCategories(): Promise<Category[]> {
  const result = await request<{ categories: Category[] }>('/api/categories')
  return result.categories
}

export function getIdeasStatus(signal?: AbortSignal): Promise<IdeasStatus> {
  return request<IdeasStatus>('/api/ideas/status', { signal })
}

export function generateIdeas(input: IdeasInput, signal?: AbortSignal): Promise<IdeasResult> {
  return request<IdeasResult>('/api/ideas/generate', {
    method: 'POST',
    body: JSON.stringify(input),
    signal,
  })
}
