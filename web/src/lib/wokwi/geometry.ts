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

export const placeholderWidth = 150
const placeholderHeaderHeight = 40
const placeholderPinSpacing = 18
const placeholderPadding = 8

/**
 * Where a placeholder box puts its pins: one row each down the left edge, under the label. The
 * pins are the ones the diagram's wires name, since nothing else is known about the part.
 */
export function placeholderLayout(pinNames: string[]): { width: number; height: number; pins: PinPosition[] } {
  const unique = [...new Set(pinNames)]
  const pins = unique.map((name, index) => ({
    name,
    x: 0,
    y: placeholderHeaderHeight + index * placeholderPinSpacing + placeholderPinSpacing / 2,
  }))
  return {
    width: placeholderWidth,
    height: placeholderHeaderHeight + unique.length * placeholderPinSpacing + placeholderPadding,
    pins,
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
