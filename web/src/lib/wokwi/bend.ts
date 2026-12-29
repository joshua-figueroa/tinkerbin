import type { Point } from './geometry'
import { stubFrom, withoutStraightJoins } from './route'

/** The ends whose pin sits wherever its wire heads first, which is every pin of a part with no drawing. */
export interface FollowingEnds {
  from?: boolean
  to?: boolean
}

const sameLine = 0.01
const stubLength = 10

function isLevel(from: Point, to: Point): boolean {
  return Math.abs(to.y - from.y) < sameLine
}

function stepBetween(from: Point, to: Point): Point[] {
  const across = to.x - from.x
  const downwards = to.y - from.y
  if (Math.abs(across) < sameLine || Math.abs(downwards) < sameLine) return []
  if (Math.abs(across) >= Math.abs(downwards)) {
    const middle = from.x + Math.round(across / 2)
    return [{ x: middle, y: from.y }, { x: middle, y: to.y }]
  }
  const middle = from.y + Math.round(downwards / 2)
  return [{ x: from.x, y: middle }, { x: to.x, y: middle }]
}

/**
 * A wire's corners with every leg level or upright, so each leg can be dragged sideways. A wire
 * with no steps is one slanted line, and gets a step in the middle. The short piece that
 * `stepsFrom` writes at a `sideFollowsWire` end becomes a leg of its own.
 */
export function reshapablePoints(points: Point[], sideFollowsWire: FollowingEnds = {}): Point[] {
  const squared = points.flatMap((point, index) => index === 0 ? [point] : [...stepBetween(points[index - 1], point), point])
  const corners = withoutStraightJoins(squared)
  if (corners.length < 2) return corners
  if (sideFollowsWire.from) corners.splice(1, 0, ...stubFrom(corners[0], corners[1]))
  if (sideFollowsWire.to) corners.splice(-1, 0, ...stubFrom(corners[corners.length - 1], corners[corners.length - 2]))
  return corners
}

/**
 * Legs by the place of their first point. The leg at a `sideFollowsWire` end decides the pin's
 * side, so it stays. Of a wire `drawn` slanted, only the step in the middle lies on what is drawn.
 */
export function draggableLegs(points: Point[], sideFollowsWire: FollowingEnds = {}, drawn: Point[] = points): number[] {
  const last = points.length - 2
  const slanted = drawn.slice(1).some((point, index) => stepBetween(drawn[index], point).length > 0)
  return points.slice(1).map((_, leg) => leg).filter((leg) =>
    (leg > 0 || !sideFollowsWire.from) && (leg < last || !sideFollowsWire.to) && (!slanted || isLevelLeg(points, leg) !== isLevelLeg(points, 0)))
}

/** How far of `distance` a leg can go before it would turn the piece at a `sideFollowsWire` pin around. */
export function furthestDrag(points: Point[], leg: number, distance: number, sideFollowsWire: FollowingEnds = {}): number {
  const level = isLevelLeg(points, leg)
  const limited = (wanted: number, pin: Point, corner: Point): number => {
    if (isLevel(pin, corner) === level) return wanted
    const length = level ? corner.y - pin.y : corner.x - pin.x
    const shortest = Math.min(Math.abs(length), stubLength) * Math.sign(length)
    return length > 0 ? Math.max(wanted, shortest - length) : Math.min(wanted, shortest - length)
  }
  let furthest = distance
  if (sideFollowsWire.from && leg === 1) furthest = limited(furthest, points[0], points[1])
  if (sideFollowsWire.to && leg === points.length - 3) furthest = limited(furthest, points[points.length - 1], points[points.length - 2])
  return furthest
}

/**
 * Slides one leg sideways. A leg that crosses it at either end stretches to follow. A pin can't
 * move and a piece running the same way would be dragged along, so there a new corner is added.
 */
export function dragLeg(points: Point[], leg: number, distance: number): Point[] {
  const from = points[leg]
  const to = points[leg + 1]
  const level = isLevel(from, to)
  const moved = (point: Point): Point => level ? { x: point.x, y: point.y + distance } : { x: point.x + distance, y: point.y }
  const staysPut = (corner: Point, beyond: Point | undefined) => beyond === undefined || isLevel(corner, beyond) === level
  return [
    ...points.slice(0, leg),
    ...(staysPut(from, points[leg - 1]) ? [from] : []),
    moved(from),
    moved(to),
    ...(staysPut(to, points[leg + 2]) ? [to] : []),
    ...points.slice(leg + 2),
  ]
}

export function isLevelLeg(points: Point[], leg: number): boolean {
  return isLevel(points[leg], points[leg + 1])
}

/** The point a distance along a path from its start, or its middle when the path is shorter than twice that. */
export function pointAlong(points: Point[], distance: number): Point {
  const lengths = points.slice(1).map((point, index) => Math.hypot(point.x - points[index].x, point.y - points[index].y))
  let left = Math.min(distance, lengths.reduce((total, length) => total + length, 0) / 2)
  for (const [index, length] of lengths.entries()) {
    if (left <= length && length > 0) {
      const share = left / length
      return { x: points[index].x + (points[index + 1].x - points[index].x) * share, y: points[index].y + (points[index + 1].y - points[index].y) * share }
    }
    left -= length
  }
  return points[0]
}
