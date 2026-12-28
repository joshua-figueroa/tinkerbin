import type { PinPosition } from './geometry'

let loading: Promise<void> | null = null

/**
 * Loads the part drawings. They are bundled with the app (the `@wokwi/elements` package), in
 * their own chunk so only the wiring view pays for them. Nothing is fetched from wokwi.com.
 */
export function loadWokwiElements(): Promise<void> {
  loading ??= import('@wokwi/elements').then(() => undefined)
  // A failed load can be tried again the next time a diagram is shown.
  loading.catch(() => { loading = null })
  return loading
}

const elementTypePattern = /^wokwi-[a-z0-9]+(?:-[a-z0-9]+)*$/

/** True when the loaded library has a drawing for this diagram part type. */
export function hasDrawingFor(type: string): boolean {
  return elementTypePattern.test(type) && customElements.get(type) !== undefined
}

const attributeNamePattern = /^[a-zA-Z][a-zA-Z0-9]*$/
const reservedAttributes = new Set(['style', 'class', 'id', 'slot', 'is', 'part', 'hidden', 'inert', 'tabindex', 'contenteditable', 'draggable'])

/**
 * True when a diagram attribute may be copied onto a drawing. Diagram text is untrusted (it can
 * be pasted in, and later drafted by an AI), so event handlers and styling never pass.
 */
export function isSafeAttribute(name: string): boolean {
  const lower = name.toLowerCase()
  return attributeNamePattern.test(name) && !lower.startsWith('on') && !reservedAttributes.has(lower)
}

interface DrawingElement extends HTMLElement {
  pinInfo?: unknown
  updateComplete?: Promise<unknown>
}

/** Creates the drawing for a part type. Call only when `hasDrawingFor(type)` is true. */
export function createDrawing(type: string, attrs: Record<string, string>): HTMLElement {
  const element = document.createElement(type)
  for (const [name, value] of Object.entries(attrs)) {
    if (isSafeAttribute(name)) element.setAttribute(name, value)
  }
  return element
}

/** Waits for a drawing to render, then reads where its pins are, relative to its top left corner. */
export async function readPins(element: HTMLElement): Promise<PinPosition[]> {
  const drawing = element as DrawingElement
  await drawing.updateComplete
  if (!Array.isArray(drawing.pinInfo)) return []
  const pins: PinPosition[] = []
  for (const pin of drawing.pinInfo as unknown[]) {
    if (typeof pin !== 'object' || pin === null) continue
    const { name, x, y } = pin as { name?: unknown; x?: unknown; y?: unknown }
    if (typeof name === 'string' && typeof x === 'number' && typeof y === 'number') pins.push({ name, x, y })
  }
  return pins
}
