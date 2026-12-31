import { useSyncExternalStore } from 'react'
import type { AIProvider, AIProviderModels } from './types'

export interface Workshop {
  mode: 'self_hosted' | 'hosted'
  active: boolean
  id?: string
  generation: number
  revision: number
  started_with_samples: boolean
  expires_at?: string
  source_url?: string
  /** Hosted mode only. A self-hosted workshop gets these with its settings. */
  ai_providers?: AIProviderModels[]
  scope: string
}

export interface CopyMarker {
  id: string
  generation: number
  revision: number
  date: string
}

export const workshopHeader = 'X-Tinkerbin-Workshop'
export const clientHeader = 'X-Tinkerbin-Client'

let current: Workshop | undefined
let epoch = 0
let requests = new AbortController()
const listeners = new Set<() => void>()
let onRevalidate: (() => void) | undefined
let onVisit: ((scope: string) => void) | undefined

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
function emit() {
  for (const listener of listeners) listener()
}

export function workshopState() { return current }
export function useWorkshop() { return useSyncExternalStore(subscribe, workshopState) }

export function publishWorkshop(next: Workshop) {
  const changed = current?.scope !== next.scope
  if (changed) {
    epoch++
    requests.abort()
    requests = new AbortController()
  }
  const revision = changed ? next.revision : Math.max(next.revision, current?.revision ?? 0)
  current = { ...next, revision }
  emit()
  return changed
}

export function configureWorkshopRequests(revalidate: () => void, visit: (scope: string) => void) {
  onRevalidate = revalidate
  onVisit = visit
}

export function revalidateWorkshop() { onRevalidate?.() }
export function noteWorkshopVisit(scope: string) { onVisit?.(scope) }

export function captureWorkshop() {
  return { current, scope: current?.scope ?? '', epoch, signal: requests.signal }
}

export function acceptWorkshopResponse(start: ReturnType<typeof captureWorkshop>, response: Response) {
  if (start.epoch !== epoch) return false
  const returned = response.headers.get(workshopHeader)
  if (returned && start.scope && returned !== start.scope) return false
  const sequence = response.headers.get('X-Tinkerbin-Revision')
  const revision = sequence === null ? 0 : Number(sequence)
  if (current && returned === current.scope && revision > current.revision) {
    current = { ...current, revision }
    emit()
  }
  return true
}

export function combineWorkshopSignal(local: AbortSignal, requested?: AbortSignal | null) {
  if (!requested) return local
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([local, requested])
  return requested
}

interface TabAI {
  provider: AIProvider | ''
  model: string
  key: string
}

const aiPreferenceKey = 'tinkerbin.hosted.ai'
function readPreference(): TabAI {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(aiPreferenceKey) ?? 'null')
    if (saved && typeof saved === 'object' && 'provider' in saved && 'model' in saved &&
      (saved.provider === 'anthropic' || saved.provider === 'openai' || saved.provider === 'gemini') && typeof saved.model === 'string') {
      return { provider: saved.provider, model: saved.model, key: '' }
    }
  } catch { /* Storage can be unavailable in a private browser. */ }
  return { provider: '', model: '', key: '' }
}

let tabAI = readPreference()
export function hostedAI() { return tabAI }
export function useHostedAI() { return useSyncExternalStore(subscribe, hostedAI) }
export function setHostedAI(value: TabAI) {
  tabAI = value
  try {
    localStorage.setItem(aiPreferenceKey, JSON.stringify({ provider: value.provider, model: value.model }))
  } catch { /* Keep the active preferences in memory. */ }
  emit()
}

function markerKey(id: string) { return `tinkerbin.workshop.copy.${id}` }
export function readCopyMarker(id?: string): CopyMarker | undefined {
  if (!id) return
  try {
    const value = JSON.parse(localStorage.getItem(markerKey(id)) ?? 'null') as CopyMarker | null
    return value?.id === id && typeof value.date === 'string' && Number.isSafeInteger(value.generation) &&
      Number.isSafeInteger(value.revision) ? value : undefined
  } catch { return }
}

let memoryMarker: CopyMarker | undefined
export function latestCopyMarker(id?: string) {
  return memoryMarker?.id === id ? memoryMarker : readCopyMarker(id)
}

export function saveCopyMarker(id: string, marker?: CopyMarker) {
  memoryMarker = marker
  try {
    if (marker) localStorage.setItem(markerKey(id), JSON.stringify(marker))
    else localStorage.removeItem(markerKey(id))
  } catch { /* The browser can still track the current tab's download. */ }
  if (current) current = { ...current }
  emit()
}
