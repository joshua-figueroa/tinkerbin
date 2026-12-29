import { useEffect, useRef, useState } from 'react'
import type { PointerEvent, RefObject } from 'react'
import type { Box, Point, Size } from '@/lib/wokwi/geometry'
import { fitView, nextZoomLevel, panBy, pinchView, revealBox, wheelZoomFactor, zoomAt } from '@/lib/wokwi/view'
import type { View } from '@/lib/wokwi/view'

export const dragThresholdPixels = 3
/** Clears the zoom controls in the corner. */
const fitInsets: Point = { x: 0, y: 48 }
const pixelsPerWheelLine = 16

interface CanvasViewOptions {
  canvas: RefObject<HTMLElement | null>
  enabled: boolean
  size: Size
  content: Box
  contentReady: boolean
  draggingPart: boolean
  /** Brought into view whenever the key changes. */
  followed: { key: string; box: Box } | null
  /** Fits the content in the view again whenever it changes. */
  fitRequest: number
  onPinchStart: () => void
}

interface Gesture {
  pointers: Map<number, Point>
  panning: boolean
  moved: boolean
}

/** Pan and zoom for the wiring canvas. A trackpad pinch arrives as a wheel event with `ctrlKey` set. */
export function useCanvasView({ canvas, enabled, size, content, contentReady, draggingPart, followed, fitRequest, onPinchStart }: CanvasViewOptions) {
  // Null until the parts have been measured, so that the first view fits all of them.
  const [storedView, setStoredView] = useState<View | null>(null)
  const [seenSize, setSeenSize] = useState(size)
  const [seenKey, setSeenKey] = useState<string | null>(null)
  const [seenFitRequest, setSeenFitRequest] = useState(fitRequest)
  const gesture = useRef<Gesture>({ pointers: new Map(), panning: false, moved: false })

  const fitted = fitView(content, size, fitInsets)
  let view = storedView ?? fitted
  let nextStoredView = storedView
  if (enabled) {
    if (seenSize !== size) {
      setSeenSize(size)
      if (storedView && seenSize.width > 0) nextStoredView = panBy(storedView, { x: (size.width - seenSize.width) / 2, y: (size.height - seenSize.height) / 2 })
    }
    if (seenFitRequest !== fitRequest) {
      setSeenFitRequest(fitRequest)
      nextStoredView = null
    }
    if (!nextStoredView && contentReady && size.width > 0) nextStoredView = fitted
    const followedKey = followed?.key ?? null
    if (!draggingPart && followedKey !== seenKey) {
      setSeenKey(followedKey)
      if (followed && nextStoredView) nextStoredView = revealBox(nextStoredView, followed.box, size)
    }
    if (nextStoredView !== storedView) setStoredView(nextStoredView)
    view = nextStoredView ?? fitted
  }

  function changeView(change: (view: View) => View) {
    setStoredView((current) => change(current ?? fitted))
  }

  function onWheel(event: WheelEvent) {
    event.preventDefault()
    if (draggingPart || !canvas.current) return
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? pixelsPerWheelLine : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? size.height : 1
    const deltaX = event.deltaX * unit
    const deltaY = event.deltaY * unit
    if (event.ctrlKey || event.metaKey) {
      const pointer = pointOn(canvas.current, { x: event.clientX, y: event.clientY })
      changeView((current) => zoomAt(current, pointer, current.scale * wheelZoomFactor(deltaY)))
    } else {
      const sideways = event.shiftKey && deltaX === 0
      changeView((current) => panBy(current, sideways ? { x: -deltaY, y: 0 } : { x: -deltaX, y: -deltaY }))
    }
  }

  // React's wheel handlers are passive, so they can't stop the page scrolling.
  const latestOnWheel = useRef(onWheel)
  useEffect(() => { latestOnWheel.current = onWheel })
  useEffect(() => {
    const element = canvas.current
    if (!element || !enabled) return
    const listener = (event: WheelEvent) => latestOnWheel.current(event)
    element.addEventListener('wheel', listener, { passive: false })
    return () => element.removeEventListener('wheel', listener)
  }, [canvas, enabled])

  function onPointerDownCapture(event: PointerEvent<HTMLElement>) {
    const { pointers } = gesture.current
    if (event.isPrimary) pointers.clear()
    if (pointers.size === 0) gesture.current.moved = false
    const onEmptySpace = !(event.target instanceof Element && event.target.closest('[data-pickable]'))
    // A finger on a part still counts, as a second one makes it a pinch.
    if (event.pointerType !== 'touch' && (event.button !== 0 || !onEmptySpace)) return
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (onEmptySpace) event.currentTarget.setPointerCapture(event.pointerId)
    if (pointers.size === 1) gesture.current.panning = onEmptySpace
    else {
      gesture.current.panning = true
      onPinchStart()
    }
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const { pointers } = gesture.current
    const previous = pointers.get(event.pointerId)
    if (!previous) return
    const position = { x: event.clientX, y: event.clientY }
    if (pointers.size === 1) {
      const distance = { x: position.x - previous.x, y: position.y - previous.y }
      if (!gesture.current.panning || (!gesture.current.moved && Math.hypot(distance.x, distance.y) <= dragThresholdPixels)) return
      gesture.current.moved = true
      pointers.set(event.pointerId, position)
      changeView((current) => panBy(current, distance))
      return
    }
    const element = event.currentTarget
    const before = firstTwo(pointers, element)
    pointers.set(event.pointerId, position)
    const after = firstTwo(pointers, element)
    gesture.current.moved = true
    changeView((current) => pinchView(current, before, after))
  }

  function onPointerEnd(event: PointerEvent<HTMLElement>) {
    gesture.current.pointers.delete(event.pointerId)
  }

  function zoomStep(direction: 'in' | 'out') {
    const middle = { x: size.width / 2, y: size.height / 2 }
    changeView((current) => zoomAt(current, middle, nextZoomLevel(current.scale, direction) ?? current.scale))
  }

  return {
    view,
    canZoomIn: nextZoomLevel(view.scale, 'in') !== null,
    canZoomOut: nextZoomLevel(view.scale, 'out') !== null,
    zoomStep,
    centre: () => setStoredView(fitted),
    reveal: (box: Box) => { if (!draggingPart) changeView((current) => revealBox(current, box, size)) },
    isPinching: () => gesture.current.pointers.size > 1,
    lastPressMoved: () => gesture.current.moved,
    pointerHandlers: { onPointerDownCapture, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd },
  }
}

function pointOn(element: Element, client: Point): Point {
  const corner = element.getBoundingClientRect()
  return { x: client.x - corner.left, y: client.y - corner.top }
}

function firstTwo(pointers: Map<number, Point>, element: Element): [Point, Point] {
  const [first, second] = pointers.values()
  return [pointOn(element, first), pointOn(element, second)]
}
