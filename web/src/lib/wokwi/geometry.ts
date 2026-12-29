export interface Point {
  x: number
  y: number
}

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

export interface PinPosition extends Point {
  name: string
}

const stepPattern = /^([vh])(-?[0-9]+(?:\.[0-9]+)?)$/

function walk(start: Point, steps: string[]): Point[] {
  const points: Point[] = []
  let current = start
  for (const step of steps) {
    const match = stepPattern.exec(step)
    if (!match) continue
    const distance = Number(match[2])
    current = match[1] === 'v' ? { x: current.x, y: current.y + distance } : { x: current.x + distance, y: current.y }
    points.push(current)
  }
  return points
}

/**
 * The points a wire passes through, following Wokwi's routing instructions: `v<n>` and `h<n>`
 * move down and right by n pixels (negative for up and left). Steps before `*` start at the
 * source pin and apply in order; steps after `*` start at the target pin and apply in reverse.
 * The two ends are then joined with a horizontal and a vertical segment. With no instructions
 * the wire is a straight line.
 */
export function wirePoints(from: Point, to: Point, instructions: string[]): Point[] {
  const split = instructions.indexOf('*')
  const fromSteps = split === -1 ? instructions : instructions.slice(0, split)
  const toSteps = split === -1 ? [] : instructions.slice(split + 1).reverse()

  const fromSide = walk(from, fromSteps)
  const toSide = walk(to, toSteps)
  if (fromSide.length === 0 && toSide.length === 0) return [from, to]

  const fromEnd = fromSide.at(-1) ?? from
  const toEnd = toSide.at(-1) ?? to
  const corner: Point[] = fromEnd.x === toEnd.x || fromEnd.y === toEnd.y ? [] : [{ x: toEnd.x, y: fromEnd.y }]
  const fromHalf = [from, ...fromSide, ...corner]
  // The target side was walked outwards from the target, so it joins on back to front.
  const toHalf = [...toSide.reverse(), to]
  if (toSide.length > 0 && corner.length === 0 && fromEnd.x === toEnd.x && fromEnd.y === toEnd.y) toHalf.shift()
  return [...fromHalf, ...toHalf]
}

/** Turns a point around a centre. Positive degrees are clockwise on screen, as in CSS. */
export function rotateAround(point: Point, centre: Point, degrees: number): Point {
  if (degrees % 360 === 0) return point
  const radians = (degrees * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const dx = point.x - centre.x
  const dy = point.y - centre.y
  return { x: centre.x + dx * cos - dy * sin, y: centre.y + dx * sin + dy * cos }
}

export type PinSide = 'left' | 'right' | 'top' | 'bottom'

export interface PlaceholderPin extends PinPosition {
  side: PinSide
}

export interface PlaceholderLayout {
  width: number
  height: number
  headerTop: number
  pins: PlaceholderPin[]
}

const placeholderWidth = 150
const placeholderHeaderHeight = 40
const placeholderPinSpacing = 18
const placeholderPadding = 8
const pinNameCharacterWidth = 7
const pinNameGap = 10

function pinNameWidth(name: string): number {
  return name.length * pinNameCharacterWidth + pinNameGap
}

function rowWidth(names: string[]): number {
  return names.reduce((total, name) => total + pinNameWidth(name), 0)
}

/** Which side of a box a line from its centre leaves by, and how far along that side. */
export function exitSide(direction: Point, width: number, height: number): { side: PinSide; along: number } {
  const across = direction.x / width
  const down = direction.y / height
  if (Math.abs(across) > Math.abs(down)) return { side: across > 0 ? 'right' : 'left', along: down / Math.abs(across) }
  return { side: down > 0 ? 'bottom' : 'top', along: across / Math.abs(down) }
}

/** A wire's direction from the centre of its box. The first step picks the side, the far end the order along it. */
export interface WireDirection {
  leaves: Point
  towards: Point
}

function distanceAlong(side: PinSide, end: Point): number {
  return side === 'left' || side === 'right' ? end.y / Math.max(1, Math.abs(end.x)) : end.x / Math.max(1, Math.abs(end.y))
}

/** Each pin goes on the side its wire leaves by, so the wire doesn't cross the box. */
export function placeholderLayout(pinNames: string[], wireDirections: ReadonlyMap<string, WireDirection> = new Map()): PlaceholderLayout {
  const names = [...new Set(pinNames)]
  const { largest } = placeholderSizeRange(names)

  // In wire order, so that two boxes joined by several wires list them the same way round.
  const wired = Array.from(wireDirections)
    .filter(([name, { leaves }]) => names.includes(name) && (leaves.x !== 0 || leaves.y !== 0))
    .map(([name, { leaves, towards }]) => {
      const { side } = exitSide(leaves, placeholderWidth, largest.height)
      return { name, side, along: distanceAlong(side, towards) }
    })
  const unwired = names.filter((name) => !wired.some((pin) => pin.name === name))
  wired.sort((a, b) => a.along - b.along)
  const namesOn = (side: PinSide) => wired.filter((pin) => pin.side === side).map((pin) => pin.name)
  const left = [...namesOn('left'), ...unwired]
  const right = namesOn('right')
  const top = namesOn('top')
  const bottom = namesOn('bottom')

  const widest = (column: string[]) => Math.max(0, ...column.map(pinNameWidth))
  const width = Math.max(placeholderWidth, rowWidth(top), rowWidth(bottom), widest(left) + widest(right))
  const headerTop = top.length > 0 ? placeholderPinSpacing : 0
  const columnTop = headerTop + placeholderHeaderHeight
  const height = columnTop
    + Math.max(left.length, right.length) * placeholderPinSpacing
    + (bottom.length > 0 ? placeholderPinSpacing : 0)
    + placeholderPadding

  const placed = new Map<string, PlaceholderPin>()
  const placeColumn = (column: string[], side: PinSide, x: number) => column.forEach((name, index) => {
    placed.set(name, { name, side, x, y: columnTop + (index + 0.5) * placeholderPinSpacing })
  })
  const placeRow = (row: string[], side: PinSide, y: number) => {
    let start = (width - rowWidth(row)) / 2
    for (const name of row) {
      placed.set(name, { name, side, x: start + pinNameWidth(name) / 2, y })
      start += pinNameWidth(name)
    }
  }
  placeColumn(left, 'left', 0)
  placeColumn(right, 'right', width)
  placeRow(top, 'top', 0)
  placeRow(bottom, 'bottom', height)

  return { width, height, headerTop, pins: names.flatMap((name) => placed.get(name) ?? []) }
}

/** The sizes a box can have, whichever sides its pins are on. */
export function placeholderSizeRange(pinNames: string[]): { smallest: Size; largest: Size } {
  const names = [...new Set(pinNames)]
  const pinless = placeholderHeaderHeight + placeholderPadding
  return {
    smallest: { width: placeholderWidth, height: pinless + (names.length > 0 ? placeholderPinSpacing : 0) },
    largest: { width: Math.max(placeholderWidth, rowWidth(names)), height: pinless + names.length * placeholderPinSpacing },
  }
}

/** The smallest area that holds every point and box, plus a margin on each side. */
export function boundsOf(points: Point[], boxes: Box[], margin: number): Box {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  const include = (x: number, y: number) => {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  for (const point of points) include(point.x, point.y)
  for (const box of boxes) {
    include(box.left, box.top)
    include(box.left + box.width, box.top + box.height)
  }
  if (left === Infinity) return { left: -margin, top: -margin, width: margin * 2, height: margin * 2 }
  return { left: left - margin, top: top - margin, width: right - left + margin * 2, height: bottom - top + margin * 2 }
}

/** The four corners of a box after it is turned around its own centre. */
export function rotatedCorners(box: Box, degrees: number): Point[] {
  const centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  return [
    { x: box.left, y: box.top },
    { x: box.left + box.width, y: box.top },
    { x: box.left, y: box.top + box.height },
    { x: box.left + box.width, y: box.top + box.height },
  ].map((corner) => rotateAround(corner, centre, degrees))
}

const safeColourPattern = /^(?:[a-zA-Z]{1,30}|#[0-9a-fA-F]{3,8})$/

/** The colour to draw a wire in. Wokwi's default is green; anything that isn't a plain colour name or hex code falls back to it. */
export function wireColour(colour: string): string {
  return safeColourPattern.test(colour) ? colour : 'green'
}
