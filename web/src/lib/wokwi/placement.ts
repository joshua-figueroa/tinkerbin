import type { ComponentDrawing } from '@/api/types'
import { componentAttribute, namedPins } from './diagram'
import type { Diagram, DiagramPart, DiagramWire } from './diagram'
import { hasDrawingFor } from './elements'
import { boundsOf, placeholderLayout, rotateAround, rotatedCorners, wirePoints } from './geometry'
import type { Box, PinPosition, PlaceholderLayout, Point, WireDirection } from './geometry'

export interface Measurement {
  width: number
  height: number
  pins: PinPosition[]
}

export interface PlacedPart {
  part: DiagramPart
  /** A drawing from the library, or a labelled box for a part it doesn't know. */
  kind: 'drawing' | 'placeholder'
  /** The matched component's own drawing, shown instead of either. */
  componentDrawing?: ComponentDrawing
  layout?: PlaceholderLayout
  /** False while a drawing is still being measured. */
  ready: boolean
  width: number
  height: number
  pins: PinPosition[]
  /** Pins the wires name that the drawing doesn't have. They are listed under the drawing. */
  unknownPins: PinPosition[]
}

export interface PlacementSources {
  /** By component ID. */
  drawings: ReadonlyMap<string, ComponentDrawing>
  libraryAvailable: boolean
  /** By `measurementKey`. */
  measurements: Readonly<Record<string, Measurement>>
}

const unknownPinSpacing = 16

export function measurementKey(part: DiagramPart): string {
  return JSON.stringify([part.id, part.type, part.attrs])
}

function pinNamesByPart(wires: DiagramWire[]): Map<string, string[]> {
  const names = new Map<string, string[]>()
  for (const wire of wires) {
    for (const end of [wire.from, wire.to]) {
      const list = names.get(end.partId) ?? []
      if (!list.includes(end.pin)) list.push(end.pin)
      names.set(end.partId, list)
    }
  }
  return names
}

function componentDrawingFor(part: DiagramPart, drawings: ReadonlyMap<string, ComponentDrawing>): ComponentDrawing | undefined {
  return drawings.get(part.attrs[componentAttribute] ?? '')
}

export function centreOf(item: PlacedPart): Point {
  return { x: item.part.left + item.width / 2, y: item.part.top + item.height / 2 }
}

export function pinPoint(item: PlacedPart, pin: Point): Point {
  return rotateAround({ x: item.part.left + pin.x, y: item.part.top + pin.y }, centreOf(item), item.part.rotate)
}

function placeholderFor(part: DiagramPart, wiredPins: string[], wireDirections?: ReadonlyMap<string, WireDirection>): PlacedPart {
  const layout = placeholderLayout([...namedPins(part), ...wiredPins], wireDirections)
  return { part, kind: 'placeholder', layout, ready: true, width: layout.width, height: layout.height, pins: layout.pins, unknownPins: [] }
}

function wireDirectionsFrom(item: PlacedPart, wires: DiagramWire[], placedById: ReadonlyMap<string, PlacedPart>): Map<string, WireDirection> {
  const centre = centreOf(item)
  const fromCentre = (point: Point) => {
    const unturned = rotateAround(point, centre, -item.part.rotate)
    return { x: unturned.x - centre.x, y: unturned.y - centre.y }
  }
  const directions = new Map<string, WireDirection>()
  for (const wire of wires) {
    const outgoing = wire.from.partId === item.part.id
    if (outgoing === (wire.to.partId === item.part.id)) continue
    const [near, far] = outgoing ? [wire.from, wire.to] : [wire.to, wire.from]
    const farItem = placedById.get(far.partId)
    if (directions.has(near.pin) || !farItem?.ready) continue
    // Pins on another box can still change sides, so aim for its centre.
    const farPin = farItem.kind === 'placeholder' ? undefined : [...farItem.pins, ...farItem.unknownPins].find((pin) => pin.name === far.pin)
    const farPoint = farPin ? pinPoint(farItem, farPin) : centreOf(farItem)
    const points = outgoing ? wirePoints(centre, farPoint, wire.instructions) : wirePoints(farPoint, centre, wire.instructions).reverse()
    const next = points.find((point) => point.x !== centre.x || point.y !== centre.y)
    if (!next) continue
    directions.set(near.pin, { leaves: fromCentre(next), towards: fromCentre(farPoint) })
  }
  return directions
}

export function placeParts(diagram: Diagram, { drawings, libraryAvailable, measurements }: PlacementSources): PlacedPart[] {
  const wiredPins = pinNamesByPart(diagram.wires)
  const items = diagram.parts.map((part): PlacedPart => {
    const wanted = wiredPins.get(part.id) ?? []
    const unknownPinsFor = (pins: PinPosition[], height: number) => wanted
      .filter((name) => !pins.some((pin) => pin.name === name))
      .map((name, index) => ({ name, x: 6, y: height + 12 + index * unknownPinSpacing }))
    const componentDrawing = componentDrawingFor(part, drawings)
    if (componentDrawing) {
      const { width, height, pins } = componentDrawing
      return { part, kind: 'drawing', componentDrawing, ready: true, width, height, pins, unknownPins: unknownPinsFor(pins, height) }
    }
    if (!libraryAvailable || !hasDrawingFor(part.type)) return placeholderFor(part, wanted)
    const measurement = measurements[measurementKey(part)]
    if (!measurement) return { part, kind: 'drawing', ready: false, width: 0, height: 0, pins: [], unknownPins: [] }
    return { part, kind: 'drawing', ready: true, ...measurement, unknownPins: unknownPinsFor(measurement.pins, measurement.height) }
  })
  const itemsById = new Map(items.map((item) => [item.part.id, item]))
  return items.map((item) => item.kind === 'placeholder'
    ? placeholderFor(item.part, wiredPins.get(item.part.id) ?? [], wireDirectionsFrom(item, diagram.wires, itemsById))
    : item)
}

export function boxOf(item: PlacedPart): Box {
  const extra = item.unknownPins.length > 0 ? 12 + item.unknownPins.length * unknownPinSpacing : 0
  return { left: item.part.left, top: item.part.top, width: Math.max(item.width, item.unknownPins.length > 0 ? 90 : 0), height: item.height + extra }
}

export function turnedCorners(item: PlacedPart): Point[] {
  return rotatedCorners({ left: item.part.left, top: item.part.top, width: item.width, height: item.height }, item.part.rotate)
}

/** The area a part covers once turned, with the names of its unknown pins. */
export function footprintOf(item: PlacedPart): Box {
  const box = boxOf(item)
  const corners = [box.left, box.left + box.width].flatMap((x) => [box.top, box.top + box.height].map((y) => ({ x, y })))
  return boundsOf(corners.map((corner) => rotateAround(corner, centreOf(item), item.part.rotate)), [], 0)
}
