import type { Box, Point } from './geometry'

export interface RouteEnd {
  partId: string
  pin: string
  position: Point
  /** What the pin sits on, when the part's footprint also covers something else. */
  body?: Box
  /** For a box's pin, which sits on whichever side its wire leaves by. */
  sideFollowsWire?: boolean
}

export interface WireToRoute {
  index: number
  from: RouteEnd
  to: RouteEnd
}

/** A pin's way out of its part: from the pin to a point just clear of the nearest edge. */
interface Exit {
  pin: Point
  clear: Point
  direction: Direction
}

interface Leg {
  from: Point
  to: Point
  pins: string[]
}

type Direction = 0 | 1 | 2 | 3
const right = 0
const down = 1
const left = 2
const up = 3
const unitVectors: Record<Direction, Point> = { [right]: { x: 1, y: 0 }, [down]: { x: 0, y: 1 }, [left]: { x: -1, y: 0 }, [up]: { x: 0, y: -1 } }

const lineSpacing = 10
const clearance = 10
const roomAround = 100
const bendCost = 40
const crossingCost = 60
const wireSpacing = 6
const crowdingCost = 20
const defaultVisitLimit = 10_000_000

/**
 * Right-angled routes around the parts, as routing steps by wire index. Past `visitLimit` the
 * remaining wires get a plain route, so that a huge diagram can't freeze the page.
 */
export function routeWires(wires: WireToRoute[], footprints: ReadonlyMap<string, Box>, visitLimit = defaultVisitLimit): Map<number, string[]> {
  const ends = wires.map((wire) => ({
    wire,
    from: exitFrom(wire.from, footprints),
    to: exitFrom(wire.to, footprints),
    pins: [`${wire.from.partId}:${wire.from.pin}`, `${wire.to.partId}:${wire.to.pin}`],
  }))
  // Every way out is kept free from the start, or the first wires would run across the other pins.
  const drawn: Leg[] = ends.flatMap(({ from, to, pins }) => [
    { from: from.pin, to: from.clear, pins: [pins[0]] },
    { from: to.pin, to: to.clear, pins: [pins[1]] },
  ])
  const boxes = [...footprints.values()]
  const area = areaAround(boxes, ends.flatMap(({ from, to }) => [from.clear, to.clear]))
  const budget = { visits: visitLimit }

  const steps = new Map<number, string[]>()
  const span = ({ from, to }: { from: Exit; to: Exit }) => Math.abs(from.pin.x - to.pin.x) + Math.abs(from.pin.y - to.pin.y)
  for (const { wire, from, to, pins } of ends.toSorted((a, b) => span(a) - span(b))) {
    const middle = findPath(from, to, boxes, area, drawn.filter((leg) => !leg.pins.some((pin) => pins.includes(pin))), budget)
      ?? [from.clear, { x: to.clear.x, y: from.clear.y }, to.clear]
    const points = withoutStraightJoins([from.pin, ...middle, to.pin])
    points.slice(1).forEach((point, index) => drawn.push({ from: points[index], to: point, pins }))
    steps.set(wire.index, stepsFrom(points, { from: wire.from.sideFollowsWire, to: wire.to.sideFollowsWire }))
  }
  return steps
}

/**
 * Writes corner points as steps that `wirePoints` turns back into the same path. It joins the two
 * sides with a horizontal and then a vertical leg, either of which may have no length, so one or
 * two legs near the middle are left out. Those are the ones that stretch when a part is dragged.
 * The pin at a `sideFollowsWire` end sits wherever its wire's first step heads, so there a short
 * step is always written.
 */
export function stepsFrom(points: Point[], sideFollowsWire: { from?: boolean; to?: boolean } = {}): string[] {
  const corners = withoutStraightJoins(points)
  if (corners.length <= 2) return []
  if (sideFollowsWire.from) corners.splice(1, 0, ...stubFrom(corners[0], corners[1]))
  if (sideFollowsWire.to) corners.splice(-1, 0, ...stubFrom(corners[corners.length - 1], corners[corners.length - 2]))
  const legs = corners.slice(1).map((to, index) => ({ from: corners[index], to, across: isAcross(corners[index], to) }))
  const last = legs.length - 1

  const spans = legs.flatMap((leg, index) => leg.across && legs[index + 1]?.across === false ? [[index, index], [index, index + 1]] : [[index, index]])
    .filter(([start, end]) => (start > 0 || !sideFollowsWire.from) && (end < last || !sideFollowsWire.to) && end - start < last)
  const pairs = spans.filter(([start, end]) => end > start)
  const offCentre = ([start, end]: number[]) => Math.abs((start + end) / 2 - last / 2)
  const [start, end] = spans.length > 0
    ? (pairs.length > 0 ? pairs : spans).reduce((best, span) => offCentre(span) < offCentre(best) ? span : best)
    // Nothing can be left out, so both sides are written up to where they meet.
    : [Math.ceil(legs.length / 2), Math.ceil(legs.length / 2) - 1]
  const fromSource = legs.slice(0, start).map((leg) => step(leg.from, leg.to))
  const fromTarget = legs.slice(end + 1).map((leg) => step(leg.to, leg.from))
  return fromTarget.length > 0 ? [...fromSource, '*', ...fromTarget] : fromSource
}

/** A point a little way along a leg, when the leg is long enough to split there. */
export function stubFrom(pin: Point, next: Point): Point[] {
  const length = Math.abs(next.x - pin.x) + Math.abs(next.y - pin.y)
  if (length <= clearance) return []
  return [{ x: pin.x + ((next.x - pin.x) / length) * clearance, y: pin.y + ((next.y - pin.y) / length) * clearance }]
}

function isAcross(from: Point, to: Point): boolean {
  return Math.abs(to.x - from.x) > Math.abs(to.y - from.y)
}

function step(from: Point, to: Point): string {
  return isAcross(from, to) ? `h${Number((to.x - from.x).toFixed(2))}` : `v${Number((to.y - from.y).toFixed(2))}`
}

function directionOf(from: Point, to: Point): Direction | null {
  const across = to.x - from.x
  const downwards = to.y - from.y
  if (Math.max(Math.abs(across), Math.abs(downwards)) < 0.01) return null
  if (isAcross(from, to)) return across > 0 ? right : left
  return downwards > 0 ? down : up
}

export function withoutStraightJoins(points: Point[]): Point[] {
  const kept: Point[] = []
  for (const point of points) {
    const last = kept.at(-1)
    if (last && directionOf(last, point) === null) continue
    const beforeLast = kept.at(-2)
    if (last && beforeLast && directionOf(beforeLast, last) === directionOf(last, point)) kept.pop()
    kept.push(point)
  }
  return kept
}

function exitFrom(end: RouteEnd, footprints: ReadonlyMap<string, Box>): Exit {
  const pin = end.position
  const box = footprints.get(end.partId) ?? { left: pin.x, top: pin.y, width: 0, height: 0 }
  const body = end.body ?? box
  const exits: [number, Direction, Point][] = [
    [Math.abs(pin.y - body.top), up, { x: pin.x, y: box.top - clearance }],
    [Math.abs(body.top + body.height - pin.y), down, { x: pin.x, y: box.top + box.height + clearance }],
    [Math.abs(pin.x - body.left), left, { x: box.left - clearance, y: pin.y }],
    [Math.abs(body.left + body.width - pin.x), right, { x: box.left + box.width + clearance, y: pin.y }],
  ]
  const [, direction, clear] = exits.reduce((nearest, exit) => exit[0] < nearest[0] ? exit : nearest)
  return { pin, clear, direction }
}

function areaAround(boxes: Box[], points: Point[]): { x: [number, number]; y: [number, number] } {
  const xs = [...boxes.flatMap((box) => [box.left, box.left + box.width]), ...points.map((point) => point.x)]
  const ys = [...boxes.flatMap((box) => [box.top, box.top + box.height]), ...points.map((point) => point.y)]
  const range = (values: number[]): [number, number] => [
    values.reduce((a, b) => Math.min(a, b), Infinity) - roomAround,
    values.reduce((a, b) => Math.max(a, b), -Infinity) + roomAround,
  ]
  return { x: range(xs), y: range(ys) }
}

function gridLines([start, end]: [number, number], extra: number[]): number[] {
  const lines = new Set(extra)
  for (let line = Math.ceil(start / lineSpacing) * lineSpacing; line <= end; line += lineSpacing) lines.add(line)
  return [...lines].sort((a, b) => a - b)
}

/** A* over where grid lines meet. How a point was reached is part of the state, as bends cost extra. */
function findPath(from: Exit, to: Exit, boxes: Box[], area: { x: [number, number]; y: [number, number] }, others: Leg[], budget: { visits: number }): Point[] | null {
  if (budget.visits <= 0) return null
  const xs = gridLines(area.x, [from.clear.x, to.clear.x])
  const ys = gridLines(area.y, [from.clear.y, to.clear.y])
  const columns = xs.length
  const blocked = blockedPoints(xs, ys, boxes)
  const extraCost = costsOfOthers(xs, ys, others)

  const start = ys.indexOf(from.clear.y) * columns + xs.indexOf(from.clear.x)
  const goal = ys.indexOf(to.clear.y) * columns + xs.indexOf(to.clear.x)
  if (blocked[start] || blocked[goal]) return null
  const arriving = opposite(to.direction)
  const finished = xs.length * ys.length * 4
  const best = new Float64Array(finished + 1).fill(Infinity)
  const cameFrom = new Int32Array(finished + 1).fill(-1)
  const estimate = (point: number) => Math.abs(xs[point % columns] - to.clear.x) + Math.abs(ys[Math.floor(point / columns)] - to.clear.y)
  const queue = new StateQueue()

  const first = start * 4 + from.direction
  best[first] = 0
  queue.push(first, estimate(start), 0)
  for (let next = queue.pop(); next; next = queue.pop()) {
    const { state, cost } = next
    if (cost > best[state]) continue
    if (state === finished) return pathTo(cameFrom[finished], cameFrom, xs, ys)
    if (budget.visits-- <= 0) return null
    const point = state >> 2
    const heading = (state & 3) as Direction
    const reach = (reached: number, total: number, remaining: number) => {
      if (total >= best[reached]) return
      best[reached] = total
      cameFrom[reached] = state
      queue.push(reached, total + remaining, total)
    }
    if (point === goal && heading !== to.direction) reach(finished, cost + (heading === arriving ? 0 : bendCost), 0)

    const column = point % columns
    const row = Math.floor(point / columns)
    for (const direction of [right, down, left, up] as const) {
      if (direction === opposite(heading)) continue
      const toColumn = column + unitVectors[direction].x
      const toRow = row + unitVectors[direction].y
      if (toColumn < 0 || toRow < 0 || toColumn >= columns || toRow >= ys.length) continue
      const neighbour = toRow * columns + toColumn
      if (blocked[neighbour]) continue
      const distance = Math.abs(xs[toColumn] - xs[column]) + Math.abs(ys[toRow] - ys[row])
      const extra = direction === right || direction === left ? extraCost.across[Math.min(point, neighbour)] : extraCost.downwards[Math.min(point, neighbour)]
      reach(neighbour * 4 + direction, cost + distance + extra + (direction === heading ? 0 : bendCost), estimate(neighbour))
    }
  }
  return null
}

function opposite(direction: Direction): Direction {
  return ((direction + 2) % 4) as Direction
}

function pathTo(last: number, cameFrom: Int32Array, xs: number[], ys: number[]): Point[] {
  const points: Point[] = []
  for (let state = last; state !== -1; state = cameFrom[state]) {
    const point = state >> 2
    points.push({ x: xs[point % xs.length], y: ys[Math.floor(point / xs.length)] })
  }
  return points.reverse()
}

function firstAtLeast(lines: number[], value: number): number {
  let low = 0
  let high = lines.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (lines[middle] < value) low = middle + 1
    else high = middle
  }
  return low
}

function blockedPoints(xs: number[], ys: number[], boxes: Box[]): Uint8Array {
  const blocked = new Uint8Array(xs.length * ys.length)
  // Turned parts have rounding errors, and a wire exactly at the clearance is fine.
  const reach = clearance - 0.001
  for (const box of boxes) {
    for (let row = firstAtLeast(ys, box.top - reach); row < ys.length && ys[row] <= box.top + box.height + reach; row += 1) {
      for (let column = firstAtLeast(xs, box.left - reach); column < xs.length && xs[column] <= box.left + box.width + reach; column += 1) {
        blocked[row * xs.length + column] = 1
      }
    }
  }
  return blocked
}

/** What crossing or crowding the other wires adds between each point and the next one right or down. */
function costsOfOthers(xs: number[], ys: number[], others: Leg[]): { across: Float64Array; downwards: Float64Array } {
  const across = new Float64Array(xs.length * ys.length)
  const downwards = new Float64Array(xs.length * ys.length)
  for (const leg of others) {
    if (isAcross(leg.from, leg.to)) addCosts(xs, ys, leg.from.x, leg.to.x, leg.from.y, across, downwards, (along, over) => over * xs.length + along)
    else addCosts(ys, xs, leg.from.y, leg.to.y, leg.from.x, downwards, across, (along, over) => along * xs.length + over)
  }
  return { across, downwards }
}

function addCosts(
  alongLines: number[], overLines: number[], a: number, b: number, position: number,
  parallel: Float64Array, crossing: Float64Array, indexOf: (along: number, over: number) => number,
) {
  const start = Math.min(a, b)
  const end = Math.max(a, b)
  for (let over = firstAtLeast(overLines, position - wireSpacing); over < overLines.length && overLines[over] < position + wireSpacing; over += 1) {
    for (let along = Math.max(0, firstAtLeast(alongLines, start) - 1); along < alongLines.length - 1 && alongLines[along] < end; along += 1) {
      const together = Math.min(end, alongLines[along + 1]) - Math.max(start, alongLines[along])
      if (together > 0) parallel[indexOf(along, over)] += together * crowdingCost
    }
  }
  const before = firstAtLeast(overLines, position) - 1
  if (before < 0) return
  for (let along = firstAtLeast(alongLines, start); along < alongLines.length && alongLines[along] <= end; along += 1) {
    crossing[indexOf(along, before)] += crossingCost
  }
}

interface QueuedState {
  state: number
  priority: number
  cost: number
  order: number
}

/** A binary heap. Among equal priorities the newest comes out first, which reaches the target sooner. */
class StateQueue {
  private readonly heap: QueuedState[] = []
  private pushed = 0

  push(state: number, priority: number, cost: number) {
    const added = { state, priority, cost, order: this.pushed++ }
    let index = this.heap.length
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (!comesBefore(added, this.heap[parent])) break
      this.heap[index] = this.heap[parent]
      index = parent
    }
    this.heap[index] = added
  }

  pop(): QueuedState | undefined {
    const first = this.heap[0]
    const last = this.heap.pop()
    if (!last || this.heap.length === 0) return first
    let index = 0
    for (;;) {
      let child = index * 2 + 1
      if (child >= this.heap.length) break
      if (child + 1 < this.heap.length && comesBefore(this.heap[child + 1], this.heap[child])) child += 1
      if (!comesBefore(this.heap[child], last)) break
      this.heap[index] = this.heap[child]
      index = child
    }
    this.heap[index] = last
    return first
  }
}

function comesBefore(a: QueuedState, b: QueuedState): boolean {
  return a.priority < b.priority || (a.priority === b.priority && a.order > b.order)
}
