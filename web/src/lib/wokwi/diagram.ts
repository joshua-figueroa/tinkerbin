import { findJsonSyntaxError } from './jsonSyntax'
import type { JsonSyntaxError } from './jsonSyntax'

/** One part of a Wokwi diagram, as far as drawing it needs. */
export interface DiagramPart {
  id: string
  type: string
  left: number
  top: number
  rotate: number
  hidden: boolean
  attrs: Record<string, string>
}

/** One end of a wire: `partId:pinName` in the file. */
export interface WireEnd {
  partId: string
  pin: string
}

export interface DiagramWire {
  from: WireEnd
  to: WireEnd
  colour: string
  /** Routing steps such as `v10`, `h-20` and `*`. */
  instructions: string[]
}

export interface Diagram {
  parts: DiagramPart[]
  wires: DiagramWire[]
}

export type DiagramReading =
  | { kind: 'empty' }
  | { kind: 'syntax-error'; error: JsonSyntaxError }
  | { kind: 'not-a-diagram'; message: string }
  | { kind: 'diagram'; diagram: Diagram }

/** The text a new diagram starts from. */
export const emptyDiagramText = `{
  "version": 1,
  "author": "",
  "editor": "wokwi",
  "parts": [],
  "connections": []
}
`

/** Wokwi's name for the serial monitor, which wires can end at although it is not a part. */
export const serialMonitorId = '$serialMonitor'

/**
 * The attribute that names the pins of a part with no drawing, separated by commas. Wokwi ignores
 * attributes it doesn't know. It is not called "pins" because Wokwi's LCDs use that for their wiring mode.
 */
export const pinNamesAttribute = 'pinNames'

/** The attribute that says which inventory component a part stands for, by ID. */
export const componentAttribute = 'component'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function readEnd(value: unknown): WireEnd | null {
  if (typeof value !== 'string') return null
  const separator = value.indexOf(':')
  if (separator <= 0 || separator === value.length - 1) return null
  return { partId: value.slice(0, separator), pin: value.slice(separator + 1) }
}

/** The pins a part with no drawing says it has. */
export function namedPins(part: DiagramPart): string[] {
  return splitPinNames(part.attrs[pinNamesAttribute] ?? '')
}

export function splitPinNames(text: string): string[] {
  return [...new Set(text.split(',').map((name) => name.trim()).filter(Boolean))]
}

/** Reads one entry of the "connections" list, or nothing if it can't be drawn. */
export function readWire(entry: unknown): DiagramWire | null {
  if (!Array.isArray(entry)) return null
  const [fromText, toText, colour, instructions] = entry as unknown[]
  const from = readEnd(fromText)
  const to = readEnd(toText)
  if (!from || !to) return null
  return {
    from,
    to,
    colour: typeof colour === 'string' ? colour : '',
    instructions: Array.isArray(instructions) ? instructions.filter((step): step is string => typeof step === 'string') : [],
  }
}

/**
 * Reads diagram.json text for drawing. This is deliberately forgiving: it draws whatever it can
 * and skips entries it can't make sense of. The server does the strict checking when the diagram
 * is saved.
 */
export function readDiagram(text: string): DiagramReading {
  if (text.trim() === '') return { kind: 'empty' }
  const syntaxError = findJsonSyntaxError(text)
  if (syntaxError) return { kind: 'syntax-error', error: syntaxError }

  const root = JSON.parse(text) as unknown
  if (!isRecord(root)) return { kind: 'not-a-diagram', message: 'A diagram must be a JSON object with "parts" and "connections" lists.' }
  if (!Array.isArray(root.parts)) return { kind: 'not-a-diagram', message: 'The diagram needs a "parts" list.' }
  if (!Array.isArray(root.connections)) return { kind: 'not-a-diagram', message: 'The diagram needs a "connections" list.' }

  const parts: DiagramPart[] = []
  const seenIds = new Set<string>()
  for (const entry of root.parts as unknown[]) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id === '' || typeof entry.type !== 'string') continue
    if (seenIds.has(entry.id)) continue
    seenIds.add(entry.id)
    const attrs: Record<string, string> = {}
    if (isRecord(entry.attrs)) {
      for (const [name, value] of Object.entries(entry.attrs)) {
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') attrs[name] = String(value)
      }
    }
    parts.push({
      id: entry.id,
      type: entry.type,
      left: numberOr(entry.left, 0),
      top: numberOr(entry.top, 0),
      rotate: numberOr(entry.rotate, 0),
      hidden: entry.hide === true,
      attrs,
    })
  }

  const wires = (root.connections as unknown[]).map(readWire).filter((wire) => wire !== null)
  return { kind: 'diagram', diagram: { parts, wires } }
}

/** How many of the parts stand for each inventory component, by component ID. */
export function countPartsByComponent(parts: DiagramPart[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const part of parts) {
    const componentId = part.attrs[componentAttribute]
    if (componentId) counts.set(componentId, (counts.get(componentId) ?? 0) + 1)
  }
  return counts
}
