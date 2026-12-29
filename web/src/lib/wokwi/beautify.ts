import { arrangeParts } from './arrange'
import type { ArrangeablePart } from './arrange'
import { namedPins } from './diagram'
import type { Diagram, DiagramWire } from './diagram'
import type { Arrangement } from './edit'
import { boundsOf, placeholderSizeRange, rotatedCorners } from './geometry'
import type { Box } from './geometry'
import { footprintOf, pinPoint, placeParts, turnedCorners } from './placement'
import type { PlacedPart, PlacementSources } from './placement'
import { routeWires } from './route'
import type { RouteEnd } from './route'

/** Spaces out the parts and gives the wires right-angled routes. Every wire keeps its two pins. */
export function beautify(diagram: Diagram, sources: PlacementSources): Arrangement {
  const visible = new Set(diagram.parts.filter((part) => !part.hidden).map((part) => part.id))
  const canRoute = ({ from, to }: DiagramWire) => from.partId !== to.partId && visible.has(from.partId) && visible.has(to.partId)
  // Old steps would decide which side a box's pins are on.
  const straightened: Diagram = { ...diagram, wires: diagram.wires.map((wire) => canRoute(wire) ? { ...wire, instructions: [] } : wire) }
  const isVisible = (item: PlacedPart) => visible.has(item.part.id)

  const stacks = stacksOf(placeParts(straightened, sources).filter(isVisible), diagram.wires)
  const shifts = arrangeParts(stacks.map(([base, ...riders]) => ({
    ...arrangeable(base, diagram.wires),
    riders: riders.map((rider) => arrangeable(rider, diagram.wires)),
  })), diagram.wires)
  const positions = new Map(diagram.parts.flatMap((part) => {
    const shift = shifts.get(part.id)
    return shift ? [[part.id, { left: Math.round(part.left + shift.x), top: Math.round(part.top + shift.y) }]] : []
  }))

  const moved = { ...straightened, parts: diagram.parts.map((part) => ({ ...part, ...positions.get(part.id) })) }
  const items = new Map(placeParts(moved, sources).filter(isVisible).map((item) => [item.part.id, item]))
  const endAt = ({ partId, pin }: DiagramWire['from']): RouteEnd | null => {
    const item = items.get(partId)
    if (!item) return null
    const known = item.pins.find((candidate) => candidate.name === pin)
    if (known) return { partId, pin, position: pinPoint(item, known), body: boundsOf(turnedCorners(item), [], 0), sideFollowsWire: item.kind === 'placeholder' }
    const unknown = item.unknownPins.find((candidate) => candidate.name === pin)
    return unknown ? { partId, pin, position: pinPoint(item, unknown) } : null
  }
  const wires = diagram.wires.flatMap((wire, index) => {
    const from = endAt(wire.from)
    const to = endAt(wire.to)
    return canRoute(wire) && from && to ? [{ index, from, to }] : []
  })
  // A wire from a stacked part leaves the whole stack, not only its own layer.
  const footprints = new Map(stacks.flatMap((stack) => {
    const whole = boundsOf([], stack.flatMap(({ part }) => items.get(part.id) ?? []).map(footprintOf), 0)
    return stack.map(({ part }): [string, Box] => [part.id, whole])
  }))
  return { positions, steps: routeWires(wires, footprints) }
}

const leastCoveredToStack = 0.6

/**
 * The parts in stacks, the largest of each first. A part with a drawing that lies mostly on another
 * is taken to be plugged into it, like a shield on its board, unless a wire joins the two: stacked
 * headers need no wire, and a draft that dropped a sensor on its board always has one.
 */
function stacksOf(items: PlacedPart[], wires: DiagramWire[]): PlacedPart[][] {
  const wired = new Set(wires.flatMap(({ from, to }) => [`${from.partId} ${to.partId}`, `${to.partId} ${from.partId}`]))
  const boxes = new Map(items.map((item) => [item, footprintOf(item)]))
  // Rounded, as the sizes of two parts alike differ by rounding errors that depend on where they are.
  const area = (item: PlacedPart) => Math.round((boxes.get(item)?.width ?? 0) * (boxes.get(item)?.height ?? 0))
  const drawn = items.filter((item) => item.kind === 'drawing' && item.ready && area(item) > 0)

  // Largest first, so a board is there before its shield, and the shield before anything on it.
  const stacks: PlacedPart[][] = []
  for (const item of drawn.toSorted((a, b) => area(b) - area(a))) {
    const liesOn = (other: PlacedPart) => sharedArea(boxes.get(item), boxes.get(other)) >= leastCoveredToStack * area(item)
    const wiredTo = (other: PlacedPart) => wired.has(`${item.part.id} ${other.part.id}`)
    const stack = stacks.find((members) => members.some(liesOn) && !members.some(wiredTo))
    if (stack) stack.push(item)
    else stacks.push([item])
  }
  const stacked = new Set(stacks.flat())
  // In the order of the file, which decides ties when the parts are arranged.
  return items.flatMap((item) => stacked.has(item) ? stacks.filter(([base]) => base === item) : [[item]])
}

function sharedArea(a: Box | undefined, b: Box | undefined): number {
  if (!a || !b) return 0
  const width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)
  const height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top)
  return Math.max(0, width) * Math.max(0, height)
}

function arrangeable(item: PlacedPart, wires: DiagramWire[]): ArrangeablePart {
  const { id } = item.part
  if (item.kind === 'placeholder') return { id, footprint: roomForBox(item, wires), pins: [] }
  return { id, footprint: footprintOf(item), pins: item.pins.map((pin) => ({ name: pin.name, ...pinPoint(item, pin) })) }
}

/** A box changes size as its pins change sides, and a turned one moves with it, as it turns around its centre. */
function roomForBox({ part }: PlacedPart, wires: DiagramWire[]): Box {
  const wired = wires.flatMap(({ from, to }) => [from, to]).filter((end) => end.partId === part.id).map((end) => end.pin)
  const { smallest, largest } = placeholderSizeRange([...namedPins(part), ...wired])
  const corners = [smallest.width, largest.width].flatMap((width) => [smallest.height, largest.height]
    .flatMap((height) => rotatedCorners({ left: part.left, top: part.top, width, height }, part.rotate)))
  return boundsOf(corners, [], 0)
}
