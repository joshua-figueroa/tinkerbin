import { ApiError, apiFailure } from './client'
import {
  acceptWorkshopResponse, captureWorkshop, clientHeader, configureWorkshopRequests, noteWorkshopVisit,
  publishWorkshop, revalidateWorkshop, saveCopyMarker, workshopHeader, workshopState,
} from './workshopState'
import type { CopyMarker, Workshop } from './workshopState'
import { downloadBlob } from '@/lib/textFile'

const MIME = 'application/vnd.tinkerbin.workshop+json'
const lockName = 'tinkerbin-workshop-cookie'
const updateEvent = 'tinkerbin.workshop.updated'

type Destination = Omit<Workshop, 'scope'>
export interface WorkshopSummary {
  exported_at: string
  components: number
  drawings: number
  projects: number
  ideas: number
}
export interface WorkshopPreview {
  workshop: Destination
  summary?: WorkshopSummary
  confirmation: string
}
let sequence = 0
let onTransition: ((previous: Workshop | undefined, next: Workshop) => void) | undefined
let reconciliation: BroadcastChannel | undefined
let visitScheduled = false
let queuedVisit = ''

export function workshopCookieAvailable() {
  return typeof navigator !== 'undefined' && navigator.locks !== undefined
}

function install(next: Workshop) {
  const previous = workshopState()
  if (publishWorkshop(next)) onTransition?.(previous, next)
  return next
}

function changed() {
  return new ApiError(409, 'workshop_changed', 'The workshop changed. Review a new confirmation to try again.')
}

async function responseAt(path: string, init: RequestInit = {}, scope: string = '') {
  const headers = new Headers(init.headers)
  headers.set(clientHeader, '1')
  if (scope) headers.set(workshopHeader, scope)
  const response = await fetch(`/api/workshop${path}`, {
    ...init, headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
  })
  if (!response.ok) {
    const err = await apiFailure(response)
    throw err
  }
  return response
}

async function metadata(response: Response): Promise<Workshop> {
  return { ...await response.json() as Destination, scope: response.headers.get(workshopHeader) ?? '' }
}

export async function refreshWorkshop() {
  const issued = ++sequence
  const loaded = await metadata(await responseAt(''))
  if (issued !== sequence) return workshopState()
  return install(loaded)
}

function announce() {
  if (reconciliation) reconciliation.postMessage('changed')
  else {
    try { localStorage.setItem(updateEvent, String(Date.now())) } catch { /* Focus also revalidates. */ }
  }
}

export function watchWorkshop(transition: (previous: Workshop | undefined, next: Workshop) => void, onFailure: (error: unknown) => void) {
  onTransition = transition
  const recheck = () => { void refreshWorkshop().catch(onFailure) }
  const foreground = () => { if (document.visibilityState === 'visible') recheck() }
  const storage = (event: StorageEvent) => { if (event.key === updateEvent) recheck() }
  if (typeof BroadcastChannel === 'function') {
    reconciliation = new BroadcastChannel(updateEvent)
    reconciliation.addEventListener('message', recheck)
  }
  window.addEventListener('pageshow', recheck)
  window.addEventListener('focus', foreground)
  window.addEventListener('storage', storage)
  document.addEventListener('visibilitychange', foreground)
  configureWorkshopRequests(recheck, (scope) => {
    if (!workshopCookieAvailable() || !scope || document.visibilityState !== 'visible') return
    queuedVisit = scope
    if (visitScheduled) return
    visitScheduled = true
    window.setTimeout(() => {
      visitScheduled = false
      void visit(queuedVisit).catch(recheck)
    }, 400)
  })
  return () => {
    onTransition = undefined
    window.removeEventListener('pageshow', recheck)
    window.removeEventListener('focus', foreground)
    window.removeEventListener('storage', storage)
    document.removeEventListener('visibilitychange', foreground)
    reconciliation?.close()
    reconciliation = undefined
    configureWorkshopRequests(() => undefined, () => undefined)
  }
}

async function cookieOperation<T>(work: () => Promise<T>): Promise<T> {
  if (!workshopCookieAvailable()) {
    throw new ApiError(503, 'browser_lock_unavailable', 'This browser cannot coordinate workshop sessions across tabs.')
  }
  return navigator.locks.request(lockName, async () => {
    try {
      return await work()
    } catch (error) {
      await refreshWorkshop().catch(() => undefined)
      throw error
    }
  })
}

async function changingResponse(path: string, init: RequestInit, scope = '') {
  const issued = ++sequence
  const loaded = await metadata(await responseAt(path, init, scope))
  if (sequence !== issued) {
    const checked = await refreshWorkshop()
    if (!checked || !matchesDestination(checked, loaded)) throw changed()
    return checked
  }
  return install(loaded)
}

export async function startWorkshop() {
  return cookieOperation(async () => {
    const current = await refreshWorkshop()
    if (current?.active) return current
    const next = await changingResponse('/start', { method: 'POST' })
    announce()
    return next
  })
}

async function visit(expected: string) {
  if (workshopState()?.scope !== expected || document.visibilityState !== 'visible') return
  await cookieOperation(async () => {
    const current = await refreshWorkshop()
    if (current?.scope !== expected || document.visibilityState !== 'visible') return
    await changingResponse('/visit', { method: 'POST' }, expected)
  })
}

export function matchesDestination(a?: Destination, b?: Destination) {
  return a !== undefined && b !== undefined && a.active === b.active && a.id === b.id &&
    a.generation === b.generation && a.revision === b.revision
}

export async function previewTransfer(file?: File): Promise<WorkshopPreview> {
  const start = captureWorkshop()
  try {
    const response = await responseAt(file ? '/import/preview' : '/clear/preview', {
      method: 'POST', body: file, signal: start.signal,
      headers: file ? { 'Content-Type': MIME } : undefined,
    }, start.scope)
    const preview = await response.json() as WorkshopPreview
    const current = captureWorkshop()
    if (start.epoch !== current.epoch || !matchesDestination(current.current, preview.workshop)) {
      await refreshWorkshop()
      const checked = captureWorkshop()
      if (start.epoch !== checked.epoch || !matchesDestination(checked.current, preview.workshop)) throw changed()
    }
    return preview
  } catch (error) {
    if (error instanceof ApiError && (error.code === 'workshop_changed' || error.code === 'workshop_unavailable')) revalidateWorkshop()
    throw error
  }
}

export async function applyTransfer(preview: WorkshopPreview, file?: File) {
  const apply = async () => {
    const current = await refreshWorkshop()
    if (!current || !matchesDestination(current, preview.workshop)) throw changed()
    const headers = new Headers({ 'X-Tinkerbin-Confirmation': preview.confirmation })
    if (file) headers.set('Content-Type', MIME)
    const next = await changingResponse(file ? '/import' : '/clear', { method: 'POST', body: file, headers }, current.scope)
    if (next.id) {
      saveCopyMarker(next.id, file && preview.summary ? {
        id: next.id, revision: next.revision, generation: next.generation, date: preview.summary.exported_at,
      } : undefined)
    }
    announce()
    if (next.mode === 'hosted') noteWorkshopVisit(next.scope)
    return next
  }
  try {
    if (preview.workshop.mode === 'hosted' && !preview.workshop.active) return await cookieOperation(apply)
    return await apply()
  } catch (error) {
    await refreshWorkshop().catch(() => undefined)
    throw error
  }
}

export async function saveWorkshopCopy(required?: Destination): Promise<CopyMarker> {
  const start = captureWorkshop()
  if (!start.current?.id || (required && !matchesDestination(start.current, required))) throw changed()
  try {
    const response = await responseAt('/export', { signal: start.signal }, start.scope)
    const blob = await response.blob()
    const header = response.headers
    const date = header.get('X-Tinkerbin-Exported-At')
    const id = header.get('X-Tinkerbin-Workshop-ID')
    const generation = Number(header.get('X-Tinkerbin-Generation'))
    const revision = Number(header.get('X-Tinkerbin-Revision'))
    if (!acceptWorkshopResponse(start, response) || !date || id !== start.current.id || generation !== start.current.generation ||
      !Number.isSafeInteger(revision) || revision < 0 || blob.size !== Number(header.get('Content-Length')) ||
      (required && (required.id !== id || required.generation !== generation || required.revision !== revision))) throw changed()
    const marker = { id, generation, revision, date }
    downloadBlob(`tinkerbin-workshop-${date.slice(0, 10)}.tinkerbin`, blob)
    saveCopyMarker(id, marker)
    if (start.current.mode === 'hosted') noteWorkshopVisit(start.scope)
    return marker
  } catch (error) {
    if (error instanceof ApiError && (error.code === 'workshop_changed' || error.code === 'workshop_unavailable')) revalidateWorkshop()
    throw error
  }
}
