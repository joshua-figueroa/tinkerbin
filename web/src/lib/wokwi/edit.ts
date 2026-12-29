import { componentAttribute, isRecord, pinNamesAttribute, readWire, splitPinNames } from './diagram'
import type { WireEnd } from './diagram'

/*
 * Edits to diagram.json text. Each takes the text and returns new text, so the text stays the one
 * copy of the diagram and everything the canvas doesn't understand is kept. Call these only with
 * text that `readDiagram` reads as a diagram.
 */

interface DiagramDocument {
  parts: unknown[]
  connections: unknown[]
  [key: string]: unknown
}

export interface NewDiagramPart {
  type: string
  left: number
  top: number
  attrs: Record<string, string>
}

export interface Arrangement {
  /** By part ID. */
  positions: ReadonlyMap<string, { left: number; top: number }>
  /** Routing steps, by place in the wires that `readDiagram` returns. */
  steps: ReadonlyMap<number, string[]>
}

const rotationStep = 90

function parse(text: string): DiagramDocument {
  return JSON.parse(text) as DiagramDocument
}

/** Writes a diagram the way Wokwi does: one line for each part and each connection. */
function format(diagram: DiagramDocument): string {
  const fields = Object.entries(diagram).map(([key, value]) => {
    const oneLineEach = (key === 'parts' || key === 'connections') && Array.isArray(value) && value.length > 0
    const written = oneLineEach
      ? `[\n${value.map((entry) => `    ${JSON.stringify(entry)}`).join(',\n')}\n  ]`
      : JSON.stringify(value, null, 2).replaceAll('\n', '\n  ')
    return `  ${JSON.stringify(key)}: ${written}`
  })
  return `{\n${fields.join(',\n')}\n}\n`
}

function changePart(text: string, partId: string, change: (part: Record<string, unknown>) => Record<string, unknown>): string {
  const diagram = parse(text)
  const index = diagram.parts.findIndex((part) => isRecord(part) && part.id === partId)
  const part = diagram.parts[index]
  if (!isRecord(part)) return text
  return format({ ...diagram, parts: diagram.parts.with(index, change(part)) })
}

/** The place in the file of the nth wire that `readDiagram` returns, which skips unreadable entries. */
function connectionIndex(diagram: DiagramDocument, wireIndex: number): number {
  let seen = -1
  return diagram.connections.findIndex((entry) => readWire(entry) !== null && ++seen === wireIndex)
}

function endText(end: WireEnd): string {
  return `${end.partId}:${end.pin}`
}

export function movePart(text: string, partId: string, position: { left: number; top: number }): string {
  return changePart(text, partId, (part) => ({ ...part, left: Math.round(position.left), top: Math.round(position.top) }))
}

/** Moves parts and reroutes wires in one edit. Gives back the same text when nothing would change. */
export function applyArrangement(text: string, { positions, steps }: Arrangement): string {
  const diagram = parse(text)
  let changed = false

  const seenIds = new Set<string>()
  const parts = diagram.parts.map((part) => {
    if (!isRecord(part) || typeof part.id !== 'string' || seenIds.has(part.id)) return part
    seenIds.add(part.id)
    const position = positions.get(part.id)
    if (!position) return part
    const left = Math.round(position.left)
    const top = Math.round(position.top)
    if (left === (part.left ?? 0) && top === (part.top ?? 0)) return part
    changed = true
    return { ...part, left, top }
  })

  let wireIndex = -1
  const connections = diagram.connections.map((entry) => {
    const wire = readWire(entry)
    if (!wire || !Array.isArray(entry)) return entry
    wireIndex += 1
    const wanted = steps.get(wireIndex)
    if (!wanted || JSON.stringify(wanted) === JSON.stringify((entry as unknown[])[3] ?? [])) return entry
    changed = true
    return [entry[0], entry[1], entry[2] ?? '', wanted, ...entry.slice(4)]
  })

  return changed ? format({ ...diagram, parts, connections }) : text
}

/** Turns a part a quarter turn clockwise. */
export function rotatePart(text: string, partId: string): string {
  return changePart(text, partId, (part) => {
    const current = typeof part.rotate === 'number' ? part.rotate : 0
    return { ...part, rotate: (current + rotationStep) % 360 }
  })
}

/** Removes a part and every wire that ends at it. */
export function removePart(text: string, partId: string): string {
  const diagram = parse(text)
  return format({
    ...diagram,
    parts: diagram.parts.filter((part) => !isRecord(part) || part.id !== partId),
    connections: diagram.connections.filter((entry) => {
      const wire = readWire(entry)
      return wire?.from.partId !== partId && wire?.to.partId !== partId
    }),
  })
}

/** A part type or name as a short ID or type: lower case letters, digits and dashes. */
export function slugFrom(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32).replace(/^-+|-+$/g, '') || 'part'
}

/** Adds a part under the first free ID for its type, such as `led2`. */
export function addPart(text: string, part: NewDiagramPart): { text: string; id: string } {
  const diagram = parse(text)
  const usedIds = new Set(diagram.parts.map((existing) => (isRecord(existing) ? existing.id : undefined)))
  const base = slugFrom(part.type.replace(/^wokwi-/, ''))
  let number = 1
  while (usedIds.has(`${base}${number}`)) number += 1
  const id = `${base}${number}`
  const entry = { type: part.type, id, top: Math.round(part.top), left: Math.round(part.left), attrs: part.attrs }
  return { text: format({ ...diagram, parts: [...diagram.parts, entry] }), id }
}

/** Gives a part with no drawing more pins to connect to. */
export function addPinNames(text: string, partId: string, names: string[]): string {
  return changePart(text, partId, (part) => {
    const attrs = isRecord(part.attrs) ? part.attrs : {}
    const existing = attrs[pinNamesAttribute]
    const all = [...splitPinNames(typeof existing === 'string' ? existing : ''), ...names]
    return { ...part, attrs: { ...attrs, [pinNamesAttribute]: [...new Set(all)].join(',') } }
  })
}

/** Says which inventory component a part stands for, or that it stands for none. Its wires stay. */
export function matchToComponent(text: string, partId: string, componentId: string | null): string {
  return changePart(text, partId, (part) => {
    const { [componentAttribute]: _previous, ...attrs } = isRecord(part.attrs) ? part.attrs : {}
    return { ...part, attrs: componentId === null ? attrs : { ...attrs, [componentAttribute]: componentId } }
  })
}

/** Connects two pins. A pin can't connect to itself, and a second identical wire is not added. */
export function addWire(text: string, from: WireEnd, to: WireEnd): string {
  const ends = [endText(from), endText(to)]
  if (ends[0] === ends[1]) return text
  const diagram = parse(text)
  const alreadyThere = diagram.connections.some((entry) => {
    const wire = readWire(entry)
    return wire !== null && ends.includes(endText(wire.from)) && ends.includes(endText(wire.to)) && endText(wire.from) !== endText(wire.to)
  })
  if (alreadyThere) return text
  return format({ ...diagram, connections: [...diagram.connections, [...ends, colourForWire(from, to), []]] })
}

export function removeWire(text: string, wireIndex: number): string {
  const diagram = parse(text)
  const index = connectionIndex(diagram, wireIndex)
  return index === -1 ? text : format({ ...diagram, connections: diagram.connections.toSpliced(index, 1) })
}

export function recolourWire(text: string, wireIndex: number, colour: string): string {
  const diagram = parse(text)
  const index = connectionIndex(diagram, wireIndex)
  const connection = diagram.connections[index]
  if (!Array.isArray(connection)) return text
  return format({ ...diagram, connections: diagram.connections.with(index, (connection as unknown[]).with(2, colour)) })
}

/**
 * Puts one end of a wire on another pin. Bends made for the old pin are dropped, and a colour that
 * came from the old pins follows the new ones. Not onto its own other end, nor to repeat a wire.
 */
export function moveWireEnd(text: string, wireIndex: number, which: 'from' | 'to', end: WireEnd): string {
  const diagram = parse(text)
  const index = connectionIndex(diagram, wireIndex)
  const connection = diagram.connections[index]
  const wire = readWire(connection)
  if (!wire || !Array.isArray(connection)) return text
  const ends = which === 'from' ? [endText(end), endText(wire.to)] : [endText(wire.from), endText(end)]
  if (ends[0] === ends[1] || endText(wire[which]) === endText(end)) return text
  const alreadyThere = diagram.connections.some((entry) => {
    const other = readWire(entry)
    return other !== null && ends.includes(endText(other.from)) && ends.includes(endText(other.to)) && endText(other.from) !== endText(other.to)
  })
  if (alreadyThere) return text
  const newEnds = which === 'from' ? ([end, wire.to] as const) : ([wire.from, end] as const)
  const colour = wire.colour === colourForWire(wire.from, wire.to) ? colourForWire(...newEnds) : connection[2]
  const moved = [...ends, colour, ...(connection as unknown[]).slice(3)]
  return format({ ...diagram, connections: diagram.connections.with(index, moved.length > 3 ? moved.with(3, []) : moved) })
}

const groundPin = /^(-|[ad]?gnd\d*|vss\d*|ground|0v|v-)(\.|$)/i
// A plus sign, a supply's name, or a voltage written as 5V, 3.3V, 3V3 or V5.
const powerPin = /^(\+.*|(vcc|vdd)\w*|vin|vbus|vbat|vsys|vmot|vm|v\+|pwr|\d+(\.\d+)?v\d*|v\d+(v\d+)?)(\.|$)/i

export function isSupplyPin(pin: string): boolean {
  return groundPin.test(pin) || powerPin.test(pin)
}

/** Black for ground and red for power, as on a real bench. Green for everything else. */
export function colourForWire(from: WireEnd, to: WireEnd): string {
  if (groundPin.test(from.pin) || groundPin.test(to.pin)) return 'black'
  if (powerPin.test(from.pin) || powerPin.test(to.pin)) return 'red'
  return 'green'
}
