import type { DiagramWire } from './diagram'
import { isSupplyPin } from './edit'
import { boundsOf, exitSide } from './geometry'
import type { Box, PinPosition, PinSide, Point } from './geometry'

export interface ArrangeablePart {
  id: string
  footprint: Box
  /** Empty for a box, whose pins move to face their wires. */
  pins: PinPosition[]
  /** Parts stacked on this one, such as a shield. They move with it. */
  riders?: ArrangeablePart[]
}

/** For each part, how many wires join it to each other part. */
type Links = Map<ArrangeablePart, Map<ArrangeablePart, number>>

/** The parts on each side of a hub, in lines. The first line is next to the hub. */
type SideLines = Record<PinSide, ArrangeablePart[][]>

const neighbourGap = 40
const smallestWireGap = 80
const wireLane = 10
const groupGap = 120
const longestRow = 560
const looseRowWidth = 600
const gridStep = 10
const sidesByPreference: PinSide[] = ['right', 'left', 'bottom', 'top']

/** How far to move each part to tidy the diagram. Parts that can stay where they are are left out. */
export function arrangeParts(separateParts: ArrangeablePart[], wires: DiagramWire[]): Map<string, Point> {
  const parts = separateParts.map((part) => ({ ...part, footprint: areaOf(membersOf(part)) }))
  const links = linksBetween(parts, wires)
  const placed: ArrangeablePart[] = []
  for (const group of groupsOf(parts, links)) {
    const arranged = placeGroup(group, links, wires)
    if (placed.length === 0) placed.push(...arranged)
    else {
      const above = areaOf(placed)
      const area = areaOf(arranged)
      const shift = { x: above.left - area.left, y: above.top + above.height + groupGap - area.top }
      placed.push(...arranged.map((part) => moveTo(part, { x: part.footprint.left + shift.x, y: part.footprint.top + shift.y })))
    }
  }
  placed.push(...placeLoose(parts.filter((part) => linksOf(part, links).size === 0), placed))

  const shifts = new Map<string, Point>()
  // The first one placed is what the rest are arranged around, so it stays.
  for (const part of placed.slice(1)) {
    const { footprint } = part
    const before = parts.find((candidate) => candidate.id === part.id)?.footprint ?? footprint
    const shift = { x: onGrid(footprint.left) - before.left, y: onGrid(footprint.top) - before.top }
    // Positions are saved as whole pixels, so a smaller shift would come back on every run.
    if (Math.abs(shift.x) < 1 && Math.abs(shift.y) < 1) continue
    for (const member of membersOf(part)) shifts.set(member.id, shift)
  }
  return shifts
}

function membersOf(part: ArrangeablePart): ArrangeablePart[] {
  return [part, ...(part.riders ?? [])]
}

function linksBetween(parts: ArrangeablePart[], wires: DiagramWire[]): Links {
  const byId = new Map(parts.flatMap((part) => membersOf(part).map((member) => [member.id, part])))
  const links: Links = new Map(parts.map((part) => [part, new Map()]))
  for (const wire of wires) {
    const from = byId.get(wire.from.partId)
    const to = byId.get(wire.to.partId)
    if (!from || !to || from === to) continue
    links.get(from)?.set(to, wiresBetween(from, to, links) + 1)
    links.get(to)?.set(from, wiresBetween(to, from, links) + 1)
  }
  return links
}

function linksOf(part: ArrangeablePart, links: Links): Map<ArrangeablePart, number> {
  return links.get(part) ?? new Map()
}

function wiresBetween(a: ArrangeablePart, b: ArrangeablePart, links: Links): number {
  return linksOf(a, links).get(b) ?? 0
}

/** Parts joined by wires, the largest group first. */
function groupsOf(parts: ArrangeablePart[], links: Links): ArrangeablePart[][] {
  const groups: ArrangeablePart[][] = []
  const seen = new Set<ArrangeablePart>()
  for (const part of parts) {
    if (seen.has(part) || linksOf(part, links).size === 0) continue
    const group = new Set([part])
    // A set can grow while it is being walked, and the new parts are visited too.
    for (const member of group) for (const neighbour of linksOf(member, links).keys()) group.add(neighbour)
    for (const member of group) seen.add(member)
    groups.push(parts.filter((candidate) => group.has(candidate)))
  }
  return groups.sort((a, b) => b.length - a.length)
}

function hubOf(group: ArrangeablePart[], links: Links): ArrangeablePart {
  const wireCount = (part: ArrangeablePart) => total([...linksOf(part, links).values()])
  // Rounded, as the sizes of two parts alike differ by rounding errors that depend on where they are.
  const size = ({ footprint }: ArrangeablePart) => Math.round(footprint.width * footprint.height)
  return group.reduce((best, part) => (wireCount(part) - wireCount(best) || size(part) - size(best)) > 0 ? part : best)
}

/** Every part of a group where it should go, the hub first and unmoved. */
function placeGroup(group: ArrangeablePart[], links: Links, wires: DiagramWire[]): ArrangeablePart[] {
  const hub = hubOf(group, links)
  const lines = firstLines(hub, group.filter((part) => wiresBetween(hub, part, links) > 0), wires)
  addOuterLines(lines, hub, group, links)

  const { left, top, width, height } = hub.footprint
  const middle = { x: left + width / 2, y: top + height / 2 }
  const gapsFor = (side: PinSide) => lines[side].map((line, index) => {
    const inner = lines[side][index - 1] ?? [hub]
    const crossing = total(line.flatMap((part) => inner.map((other) => wiresBetween(part, other, links))))
    return Math.max(smallestWireGap, neighbourGap + wireLane * crossing)
  })

  const placed = [hub]
  for (const side of ['left', 'right'] as const) {
    const gaps = gapsFor(side)
    let edge = side === 'left' ? left : left + width
    lines[side].forEach((line, index) => {
      const direction = side === 'left' ? -1 : 1
      const near = edge + direction * gaps[index]
      let y = middle.y - lengthOf(line, 'height') / 2
      for (const part of line) {
        placed.push(moveTo(part, { x: side === 'left' ? near - part.footprint.width : near, y }))
        y += part.footprint.height + neighbourGap
      }
      edge = near + direction * Math.max(...line.map((part) => part.footprint.width))
    })
  }
  // The rows clear the columns as well as the hub, so the corners can't collide.
  const columns = areaOf(placed)
  for (const side of ['top', 'bottom'] as const) {
    const gaps = gapsFor(side)
    let edge = side === 'top' ? columns.top : columns.top + columns.height
    lines[side].forEach((line, index) => {
      const direction = side === 'top' ? -1 : 1
      const near = edge + direction * gaps[index]
      let x = middle.x - lengthOf(line, 'width') / 2
      for (const part of line) {
        placed.push(moveTo(part, { x, y: side === 'top' ? near - part.footprint.height : near }))
        x += part.footprint.width + neighbourGap
      }
      edge = near + direction * Math.max(...line.map((part) => part.footprint.height))
    })
  }
  return placed
}

/** The parts wired to the hub, each on the side of the hub pins it uses. */
function firstLines(hub: ArrangeablePart, neighbours: ArrangeablePart[], wires: DiagramWire[]): SideLines {
  const { left, top, width, height } = hub.footprint
  const sides: Record<PinSide, ArrangeablePart[]> = { left: [], right: [], top: [], bottom: [] }
  const offsets = new Map<ArrangeablePart, Point>()
  for (const part of neighbours) {
    const pin = averageHubPin(hub, part, wires)
    const offset = pin ? { x: pin.x - left - width / 2, y: pin.y - top - height / 2 } : null
    offsets.set(part, offset ?? { x: 0, y: 0 })
    if (offset && (offset.x !== 0 || offset.y !== 0)) sides[exitSide(offset, width, height).side].push(part)
  }
  const sideLength = (side: PinSide) => lengthOf(sides[side], side === 'left' || side === 'right' ? 'height' : 'width')
  for (const part of neighbours) {
    if (Object.values(sides).some((side) => side.includes(part))) continue
    sides[sidesByPreference.reduce((best, side) => sideLength(side) < sideLength(best) ? side : best)].push(part)
  }

  const offsetOf = (part: ArrangeablePart) => offsets.get(part) ?? { x: 0, y: 0 }
  for (const side of sidesByPreference) {
    const axis = side === 'left' || side === 'right' ? 'y' : 'x'
    sides[side].sort((a, b) => offsetOf(a)[axis] - offsetOf(b)[axis])
  }
  for (const row of ['top', 'bottom'] as const) {
    while (sides[row].length > 1 && lengthOf(sides[row], 'width') > Math.max(longestRow, width * 2)) {
      const fromLeft = -offsetOf(sides[row][0]).x > offsetOf(sides[row][sides[row].length - 1]).x
      const part = fromLeft ? sides[row].shift() : sides[row].pop()
      if (!part) break
      const column = sides[fromLeft ? 'left' : 'right']
      // Each one further in along the row goes further out, so its wires nest inside the last one's.
      if (row === 'top') column.unshift(part)
      else column.push(part)
    }
  }
  const asLines = (line: ArrangeablePart[]) => line.length > 0 ? [line] : []
  return { left: asLines(sides.left), right: asLines(sides.right), top: asLines(sides.top), bottom: asLines(sides.bottom) }
}

/** Nearly everything shares power and ground, so they only count for a part that uses nothing else. */
function averageHubPin(hub: ArrangeablePart, part: ArrangeablePart, wires: DiagramWire[]): Point | null {
  const holds = (unit: ArrangeablePart, partId: string) => membersOf(unit).some((member) => member.id === partId)
  const pins = wires.flatMap(({ from, to }) => {
    const end = holds(hub, from.partId) && holds(part, to.partId) ? from : holds(hub, to.partId) && holds(part, from.partId) ? to : null
    return membersOf(hub).find((member) => member.id === end?.partId)?.pins.find((pin) => pin.name === end?.pin) ?? []
  })
  const signals = pins.filter((pin) => !isSupplyPin(pin.name))
  const counted = signals.length > 0 ? signals : pins
  if (counted.length === 0) return null
  return { x: total(counted.map((pin) => pin.x)) / counted.length, y: total(counted.map((pin) => pin.y)) / counted.length }
}

/** Puts what hangs off each part one line further out on the same side. */
function addOuterLines(lines: SideLines, hub: ArrangeablePart, group: ArrangeablePart[], links: Links) {
  const reached = new Set([hub, ...Object.values(lines).flat(2)])
  let ring = [...reached].slice(1)
  while (ring.length > 0) {
    const next = group.filter((part) => !reached.has(part) && ring.some((inner) => wiresBetween(part, inner, links) > 0))
    const parentOf = new Map(next.map((part) => [
      part,
      group.filter((inner) => ring.includes(inner)).reduce((best, inner) => wiresBetween(part, inner, links) > wiresBetween(part, best, links) ? inner : best),
    ]))
    for (const side of sidesByPreference) {
      const line = (lines[side].at(-1) ?? []).flatMap((parent) => next.filter((part) => parentOf.get(part) === parent))
      if (line.length > 0) lines[side].push(line)
    }
    for (const part of next) reached.add(part)
    ring = next
  }
}

function placeLoose(loose: ArrangeablePart[], placed: ArrangeablePart[]): ArrangeablePart[] {
  if (loose.length === 0) return []
  const above = placed.length > 0 ? areaOf(placed) : null
  const start = above ? { x: above.left, y: above.top + above.height + groupGap } : { x: loose[0].footprint.left, y: loose[0].footprint.top }
  const right = start.x + Math.max(looseRowWidth, above?.width ?? 0)
  let { x, y } = start
  let rowHeight = 0
  return loose.map((part) => {
    if (x > start.x && x + part.footprint.width > right) {
      x = start.x
      y += rowHeight + neighbourGap
      rowHeight = 0
    }
    const moved = moveTo(part, { x, y })
    x += part.footprint.width + neighbourGap
    rowHeight = Math.max(rowHeight, part.footprint.height)
    return moved
  })
}

function moveTo(part: ArrangeablePart, corner: Point): ArrangeablePart {
  return { ...part, footprint: { ...part.footprint, left: corner.x, top: corner.y } }
}

function areaOf(parts: ArrangeablePart[]): Box {
  return boundsOf([], parts.map((part) => part.footprint), 0)
}

function lengthOf(line: ArrangeablePart[], dimension: 'width' | 'height'): number {
  return total(line.map((part) => part.footprint[dimension])) + Math.max(0, line.length - 1) * neighbourGap
}

function total(numbers: number[]): number {
  return numbers.reduce((sum, number) => sum + number, 0)
}

function onGrid(value: number): number {
  // Nudged, so a value halfway between two lines doesn't go either way with its rounding errors.
  return Math.round(value / gridStep - 1e-6) * gridStep
}
