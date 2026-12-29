import type { Box, Point } from './geometry'

/** `x` and `y` are where the diagram's origin is on the canvas, in screen pixels. */
export interface View {
  x: number
  y: number
  scale: number
}

export interface Size {
  width: number
  height: number
}

const zoomLevels = [0.25, 0.33, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4]
const minimumScale = 0.25
const maximumScale = 4
const revealMargin = 24
const leastVisiblePixels = 24
/** A mouse wheel reports about 100 a notch, a trackpad pinch only a few at a time. */
const largestWheelStep = 25

export function fitView(bounds: Box, canvas: Size, insets: Point): View {
  const width = canvas.width - insets.x * 2
  const height = canvas.height - insets.y * 2
  const measured = width > 0 && height > 0 && bounds.width > 0 && bounds.height > 0
  const scale = measured ? Math.min(1, width / bounds.width, height / bounds.height) : 1
  return centreOn(bounds, canvas, scale)
}

function centreOn(box: Box, canvas: Size, scale: number): View {
  return {
    x: canvas.width / 2 - (box.left + box.width / 2) * scale,
    y: canvas.height / 2 - (box.top + box.height / 2) * scale,
    scale,
  }
}

export function panBy(view: View, distance: Point): View {
  return { ...view, x: view.x + distance.x, y: view.y + distance.y }
}

export function zoomAt(view: View, anchor: Point, scale: number): View {
  // Fitting a huge diagram can already be below the usual minimum. Zooming out must not zoom in.
  const allowed = Math.min(maximumScale, Math.max(Math.min(minimumScale, view.scale), scale))
  const ratio = allowed / view.scale
  return { x: anchor.x - (anchor.x - view.x) * ratio, y: anchor.y - (anchor.y - view.y) * ratio, scale: allowed }
}

export function nextZoomLevel(scale: number, direction: 'in' | 'out'): number | null {
  const level = direction === 'in' ? zoomLevels.find((candidate) => candidate > scale) : zoomLevels.findLast((candidate) => candidate < scale)
  return level ?? null
}

export function wheelZoomFactor(deltaY: number): number {
  const step = Math.max(-largestWheelStep, Math.min(largestWheelStep, deltaY))
  return Math.exp(-step / 100)
}

export function pinchView(view: View, before: [Point, Point], after: [Point, Point]): View {
  const distanceBefore = Math.hypot(before[0].x - before[1].x, before[0].y - before[1].y)
  const distanceAfter = Math.hypot(after[0].x - after[1].x, after[0].y - after[1].y)
  const middleBefore = middleOf(before)
  const middleAfter = middleOf(after)
  const moved = panBy(view, { x: middleAfter.x - middleBefore.x, y: middleAfter.y - middleBefore.y })
  return distanceBefore > 0 ? zoomAt(moved, middleAfter, view.scale * (distanceAfter / distanceBefore)) : moved
}

function middleOf([first, second]: [Point, Point]): Point {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }
}

/** Returns the same view when enough of `box` can be seen already. */
export function revealBox(view: View, box: Box, canvas: Size): View {
  if (canvas.width <= 0 || canvas.height <= 0) return view
  const left = view.x + box.left * view.scale
  const top = view.y + box.top * view.scale
  const width = box.width * view.scale
  const height = box.height * view.scale
  if (isVisible(left, width, canvas.width) && isVisible(top, height, canvas.height)) return view
  return panBy(view, { x: distanceIntoView(left, width, canvas.width), y: distanceIntoView(top, height, canvas.height) })
}

function isVisible(start: number, length: number, available: number): boolean {
  return Math.min(start + length, available) - Math.max(start, 0) >= Math.min(leastVisiblePixels, length)
}

function distanceIntoView(start: number, length: number, available: number): number {
  if (length + revealMargin * 2 > available) return (available - length) / 2 - start
  if (start < revealMargin) return revealMargin - start
  return Math.min(0, available - revealMargin - length - start)
}
