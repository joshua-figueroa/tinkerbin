import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent } from 'react'
import { ZoomInIcon, ZoomOutIcon } from 'lucide-react'
import { cn } from 'cn'
import { componentDrawingImageUrl } from '@/api/client'
import type { ComponentDrawing } from '@/api/types'
import { LoadingStatus } from '@/components/LoadingStatus'
import { Button } from '@/components/ui/button'
import { dragThresholdPixels, useCanvasView } from '@/hooks/useCanvasView'
import { componentAttribute, namedPins, serialMonitorId } from '@/lib/wokwi/diagram'
import type { Diagram, DiagramPart, DiagramWire, WireEnd } from '@/lib/wokwi/diagram'
import { createDrawing, hasDrawingFor, loadWokwiElements, readPins } from '@/lib/wokwi/elements'
import { boundsOf, placeholderLayout, rotateAround, rotatedCorners, wireColour, wirePoints } from '@/lib/wokwi/geometry'
import type { Box, PinPosition, PlaceholderLayout, PlaceholderPin, Point } from '@/lib/wokwi/geometry'
import type { Size, View } from '@/lib/wokwi/view'

/** What is picked out on the canvas. Wires are numbered as they are in `diagram.wires`. */
export type DiagramSelection = { kind: 'part'; id: string } | { kind: 'wire'; index: number }

/** Given to a diagram that can be edited. The diagram reports what the user does and changes nothing itself. */
export interface DiagramEditing {
  selection: DiagramSelection | null
  /** The pin a new wire starts from, while one is being drawn. */
  wireStart: WireEnd | null
  disabled: boolean
  /** Told the area the parts and wires cover, so new parts can go beside them. */
  onContentBounds: (bounds: Box) => void
  onSelect: (selection: DiagramSelection | null) => void
  onChoosePin: (end: WireEnd) => void
  onMovePart: (partId: string, position: { left: number; top: number }) => void
}

export type ComponentDrawings = ReadonlyMap<string, ComponentDrawing>

const noDrawings: ComponentDrawings = new Map()

interface WiringDiagramProps {
  diagram: Diagram
  /** Components' own drawings, by component ID. They come before the library's. */
  drawings?: ComponentDrawings
  /** Leave out for a picture. */
  editing?: DiagramEditing
}

interface PartDrag {
  partId: string
  pointerId: number
  startX: number
  startY: number
  dx: number
  dy: number
}

interface Measurement {
  width: number
  height: number
  pins: PinPosition[]
}

interface PlacedPart {
  part: DiagramPart
  /** A drawing from the library, or a labelled box for a part it doesn't know. */
  kind: 'drawing' | 'placeholder'
  /** The matched component's own drawing, shown instead of either. */
  componentDrawing?: ComponentDrawing
  /** Set for a placeholder. */
  layout?: PlaceholderLayout
  /** False while a drawing is still being measured. */
  ready: boolean
  width: number
  height: number
  pins: PinPosition[]
  /** Pins the wires name that the drawing doesn't have. They are listed under the drawing. */
  unknownPins: PinPosition[]
}

const diagramMargin = 24
const gridSpacing = 20
const strongGridSpacing = 100
const closestGridLinesPixels = 8
const arrowKeyDirections: Record<string, Point | undefined> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
}
const unknownPinSpacing = 16

function measurementKey(part: DiagramPart): string {
  return JSON.stringify([part.id, part.type, part.attrs])
}

function endLabel(end: WireEnd): string {
  return `${end.partId}:${end.pin}`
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

function centreOf(item: PlacedPart): Point {
  return { x: item.part.left + item.width / 2, y: item.part.top + item.height / 2 }
}

function pinPoint(item: PlacedPart, pin: Point): Point {
  return rotateAround({ x: item.part.left + pin.x, y: item.part.top + pin.y }, centreOf(item), item.part.rotate)
}

function placeholderFor(part: DiagramPart, wiredPins: string[], wireDirections?: ReadonlyMap<string, Point>): PlacedPart {
  const layout = placeholderLayout([...namedPins(part), ...wiredPins], wireDirections)
  return { part, kind: 'placeholder', layout, ready: true, width: layout.width, height: layout.height, pins: layout.pins, unknownPins: [] }
}

/**
 * Which way each wire of a placeholder box heads, from the box's centre and before the box is
 * turned. Pins on other boxes may still move, so a wire to one is taken to go to its centre.
 */
function wireDirectionsFrom(item: PlacedPart, wires: DiagramWire[], placedById: ReadonlyMap<string, PlacedPart>): Map<string, Point> {
  const centre = centreOf(item)
  const directions = new Map<string, Point>()
  for (const wire of wires) {
    const outgoing = wire.from.partId === item.part.id
    if (outgoing === (wire.to.partId === item.part.id)) continue
    const [near, far] = outgoing ? [wire.from, wire.to] : [wire.to, wire.from]
    const farItem = placedById.get(far.partId)
    if (directions.has(near.pin) || !farItem?.ready) continue
    const farPin = farItem.kind === 'placeholder' ? undefined : [...farItem.pins, ...farItem.unknownPins].find((pin) => pin.name === far.pin)
    const farPoint = farPin ? pinPoint(farItem, farPin) : centreOf(farItem)
    const points = outgoing ? wirePoints(centre, farPoint, wire.instructions) : wirePoints(farPoint, centre, wire.instructions).reverse()
    const next = points.find((point) => point.x !== centre.x || point.y !== centre.y)
    if (!next) continue
    const unturned = rotateAround(next, centre, -item.part.rotate)
    directions.set(near.pin, { x: unturned.x - centre.x, y: unturned.y - centre.y })
  }
  return directions
}

function typeLabel(type: string): string {
  return type.replace(/^wokwi-/, '') || 'unknown part'
}

/**
 * Draws a Wokwi diagram: each part at its position and every wire between pins. There is no
 * simulation. Parts the drawing library doesn't know appear as labelled boxes, so nothing in the
 * file goes missing. With `editing` it becomes a canvas to move around and zoom, where parts can be
 * dragged and pins and wires can be chosen.
 */
export function WiringDiagram({ diagram: savedDiagram, drawings = noDrawings, editing }: WiringDiagramProps) {
  const [library, setLibrary] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [measurements, setMeasurements] = useState<Record<string, Measurement>>({})
  const [frameSize, setFrameSize] = useState<Size>({ width: 0, height: 0 })
  const frame = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<PartDrag | null>(null)
  const [pointer, setPointer] = useState<Point | null>(null)

  // A part being dragged is drawn where the pointer has it. The text changes once, on release.
  const diagram = useMemo<Diagram>(() => drag === null ? savedDiagram : {
    ...savedDiagram,
    parts: savedDiagram.parts.map((part) => part.id === drag.partId ? { ...part, left: part.left + drag.dx, top: part.top + drag.dy } : part),
  }, [savedDiagram, drag])

  useEffect(() => {
    let cancelled = false
    loadWokwiElements().then(
      () => { if (!cancelled) setLibrary('ready') },
      () => { if (!cancelled) setLibrary('unavailable') },
    )
    return () => { cancelled = true }
  }, [])

  useLayoutEffect(() => {
    const element = frame.current
    if (!element) return
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element
      setFrameSize((current) => current.width === width && current.height === height ? current : { width, height })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const placed = useMemo<PlacedPart[]>(() => {
    if (library === 'loading') return []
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
      if (library === 'unavailable' || !hasDrawingFor(part.type)) {
        return placeholderFor(part, wanted)
      }
      const measurement = measurements[measurementKey(part)]
      if (!measurement) return { part, kind: 'drawing', ready: false, width: 0, height: 0, pins: [], unknownPins: [] }
      return { part, kind: 'drawing', ready: true, ...measurement, unknownPins: unknownPinsFor(measurement.pins, measurement.height) }
    })
    const itemsById = new Map(items.map((item) => [item.part.id, item]))
    return items.map((item) => item.kind === 'placeholder'
      ? placeholderFor(item.part, wiredPins.get(item.part.id) ?? [], wireDirectionsFrom(item, diagram.wires, itemsById))
      : item)
  }, [diagram, drawings, library, measurements])

  const placedById = useMemo(() => new Map(placed.map((item) => [item.part.id, item])), [placed])

  function boxOf(item: PlacedPart): Box {
    const extra = item.unknownPins.length > 0 ? 12 + item.unknownPins.length * unknownPinSpacing : 0
    return { left: item.part.left, top: item.part.top, width: Math.max(item.width, item.unknownPins.length > 0 ? 90 : 0), height: item.height + extra }
  }

  /** Where a wire end is on the diagram, or null when it can't be drawn. */
  function positionOf(end: WireEnd): Point | null {
    const item = placedById.get(end.partId)
    if (!item || !item.ready) return null
    const pin = item.pins.find((candidate) => candidate.name === end.pin) ?? item.unknownPins.find((candidate) => candidate.name === end.pin)
    return pin ? pinPoint(item, pin) : null
  }

  const routes = diagram.wires.map((wire) => {
    const from = positionOf(wire.from)
    const to = positionOf(wire.to)
    return { wire, points: from && to ? wirePoints(from, to, wire.instructions) : null }
  })

  function turnedCorners(item: PlacedPart): Point[] {
    return rotatedCorners({ left: item.part.left, top: item.part.top, width: item.width, height: item.height }, item.part.rotate)
  }

  function selectedArea(): { key: string; box: Box } | null {
    const selection = editing?.selection
    if (selection?.kind === 'part') {
      const item = placedById.get(selection.id)
      if (!item?.ready) return null
      return { key: JSON.stringify([selection.id, item.part.left, item.part.top, item.part.rotate]), box: boundsOf(turnedCorners(item), [], 0) }
    }
    const points = selection?.kind === 'wire' ? routes[selection.index]?.points : null
    return selection?.kind === 'wire' && points ? { key: `wire ${selection.index}`, box: boundsOf(points, [], 0) } : null
  }

  const bounds = boundsOf(
    [...routes.flatMap((route) => route.points ?? []), ...placed.flatMap(turnedCorners)],
    placed.map(boxOf),
    diagramMargin,
  )
  const canvasView = useCanvasView({
    canvas: frame,
    enabled: editing !== undefined,
    size: frameSize,
    content: bounds,
    contentReady: placed.length > 0 && placed.every((item) => item.ready),
    draggingPart: drag !== null,
    followed: selectedArea(),
    onPinchStart: () => setDrag(null),
  })
  const pictureScale = frameSize.width > 0 && bounds.width > frameSize.width ? frameSize.width / bounds.width : 1
  const view: View = editing ? canvasView.view : { x: -bounds.left * pictureScale, y: -bounds.top * pictureScale, scale: pictureScale }
  useEffect(() => { editing?.onContentBounds(boundsWithoutMargin(bounds, diagramMargin)) })

  function startDrag(event: PointerEvent<HTMLButtonElement>, partId: string) {
    if (!editing || editing.disabled || event.button !== 0 || drag !== null || canvasView.isPinching()) return
    event.currentTarget.setPointerCapture(event.pointerId)
    editing.onSelect({ kind: 'part', id: partId })
    setDrag({ partId, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, dx: 0, dy: 0 })
  }

  function continueDrag(event: PointerEvent<HTMLButtonElement>) {
    if (drag === null || event.pointerId !== drag.pointerId) return
    const screenX = event.clientX - drag.startX
    const screenY = event.clientY - drag.startY
    const started = drag.dx !== 0 || drag.dy !== 0 || Math.hypot(screenX, screenY) > dragThresholdPixels
    if (started) setDrag({ ...drag, dx: screenX / view.scale, dy: screenY / view.scale })
  }

  function endDrag(event: PointerEvent<HTMLButtonElement>) {
    if (drag === null || event.pointerId !== drag.pointerId) return
    setDrag(null)
    const part = savedDiagram.parts.find((candidate) => candidate.id === drag.partId)
    if (part && !editing?.disabled && (drag.dx !== 0 || drag.dy !== 0)) {
      editing?.onMovePart(part.id, { left: part.left + drag.dx, top: part.top + drag.dy })
    }
  }

  function moveWithArrowKeys(event: KeyboardEvent<HTMLButtonElement>, part: DiagramPart) {
    const direction = arrowKeyDirections[event.key]
    if (!direction || !editing || editing.disabled) return
    event.preventDefault()
    const distance = event.shiftKey ? 1 : 10
    editing.onSelect({ kind: 'part', id: part.id })
    editing.onMovePart(part.id, { left: part.left + direction.x * distance, top: part.top + direction.y * distance })
  }

  /** Follows the pointer with the loose end of a new wire. */
  function trackPointer(event: PointerEvent<HTMLDivElement>) {
    if (!editing?.wireStart) return
    const canvas = event.currentTarget.getBoundingClientRect()
    setPointer({ x: (event.clientX - canvas.left - view.x) / view.scale, y: (event.clientY - canvas.top - view.y) / view.scale })
  }

  const looseEndStart = editing?.wireStart ? positionOf(editing.wireStart) : null

  const partCount = diagram.parts.length
  const wireCount = diagram.wires.length
  const summary = `Wiring diagram with ${partCount} ${partCount === 1 ? 'part' : 'parts'} and ${wireCount} ${wireCount === 1 ? 'wire' : 'wires'}`

  return (
    <div>
      <div
        ref={frame}
        // Not overflow-hidden while editing: browsers scroll that to reach whatever has the focus.
        className={cn('drawing-paper relative rounded-md border border-border bg-card', editing ? 'h-[clamp(280px,55dvh,560px)] overflow-clip' : 'overflow-hidden')}
        role={library === 'loading' ? undefined : editing ? 'group' : 'img'}
        aria-label={library === 'loading' ? undefined : editing ? `Editing: ${summary}` : summary}
        style={editing ? gridLines(view) : { height: library === 'loading' ? 120 : bounds.height * view.scale }}
      >
        {library === 'loading' ? (
          <LoadingStatus label="Loading part drawings…" className="p-4 text-[13.5px]" />
        ) : (
          <div
            // Parts can react to clicks and keys in a simulator. Here they are a picture.
            inert={!editing}
            className={cn('relative h-full', editing ? 'cursor-grab touch-none overflow-clip select-none active:cursor-grabbing' : 'overflow-hidden')}
            data-canvas
            {...(editing && {
              ...canvasView.pointerHandlers,
              onPointerMove: (event: PointerEvent<HTMLDivElement>) => { canvasView.pointerHandlers.onPointerMove(event); trackPointer(event) },
              onClick: (event: MouseEvent<HTMLDivElement>) => {
                const onEmptySpace = !(event.target instanceof Element && event.target.closest('[data-pickable]'))
                if (onEmptySpace && !canvasView.lastPressMoved()) editing.onSelect(null)
              },
            })}
          >
            <div
              className="relative origin-top-left"
              style={{ width: bounds.width, height: bounds.height, transform: `translate(${view.x + bounds.left * view.scale}px, ${view.y + bounds.top * view.scale}px) scale(${view.scale})` }}
            >
              {placed.map((item) => (
                <div
                  key={measurementKey(item.part)}
                  className="absolute w-max leading-none"
                  data-part-id={item.part.id}
                  style={{
                    left: item.part.left - bounds.left,
                    top: item.part.top - bounds.top,
                    // Turn around the part itself, not the list of unknown pins under it.
                    transformOrigin: item.ready ? `${item.width / 2}px ${item.height / 2}px` : undefined,
                    transform: item.part.rotate ? `rotate(${item.part.rotate}deg)` : undefined,
                    visibility: item.part.hidden ? 'hidden' : undefined,
                  }}
                >
                  <div inert>
                    {item.componentDrawing ? (
                      // An <img>, because the picture is someone else's SVG: scripts in it can't run here.
                      <img
                        className="block max-w-none"
                        src={componentDrawingImageUrl(item.componentDrawing)}
                        alt=""
                        draggable={false}
                        style={{ width: item.width, height: item.height }}
                        data-component-drawing={item.componentDrawing.component_id}
                      />
                    ) : item.layout ? (
                      <PlaceholderPart part={item.part} layout={item.layout} />
                    ) : (
                      <PartDrawing
                        part={item.part}
                        onMeasured={(measurement) => setMeasurements((current) => ({ ...current, [measurementKey(item.part)]: measurement }))}
                      />
                    )}
                  </div>
                  {editing && item.ready && (
                    <button
                      type="button"
                      data-pickable
                      className={cn(
                        'absolute top-0 left-0 touch-none rounded-sm outline-offset-2 outline-primary select-none hover:outline-1 focus-visible:outline-2',
                        isSelectedPart(editing, item.part.id) && 'outline-2 hover:outline-2',
                        drag?.partId === item.part.id ? 'cursor-grabbing' : 'cursor-grab',
                      )}
                      style={{ width: item.width, height: item.height }}
                      aria-label={`${item.part.id}, ${typeLabel(item.part.type)}`}
                      aria-pressed={isSelectedPart(editing, item.part.id)}
                      onPointerDown={(event) => startDrag(event, item.part.id)}
                      onPointerMove={continueDrag}
                      onPointerUp={endDrag}
                      onPointerCancel={() => setDrag(null)}
                      onKeyDown={(event) => moveWithArrowKeys(event, item.part)}
                      onFocus={() => canvasView.reveal(boundsOf(turnedCorners(item), [], 0))}
                      onClick={() => editing.onSelect({ kind: 'part', id: item.part.id })}
                    />
                  )}
                  {item.unknownPins.map((pin) => (
                    <span
                      key={pin.name}
                      className="absolute flex -translate-y-1/2 items-center gap-1 font-mono text-[10px] whitespace-nowrap text-muted-foreground"
                      style={{ left: pin.x - 3, top: pin.y }}
                      data-unknown-pin={pin.name}
                    >
                      <span className="size-1.5 rounded-full border border-foreground bg-card" />
                      {pin.name} (pin not on this part)
                    </span>
                  ))}
                </div>
              ))}
              <svg
                // The loose end of a new wire can be outside the SVG.
                className="pointer-events-none absolute top-0 left-0 overflow-visible"
                width={bounds.width}
                height={bounds.height}
                viewBox={`${bounds.left} ${bounds.top} ${bounds.width} ${bounds.height}`}
              >
                {routes.map((route, index) => {
                  if (!route.points) return null
                  const points = route.points.map((point) => `${point.x},${point.y}`).join(' ')
                  return (
                    <g key={index} data-wire={`${endLabel(route.wire.from)} ${endLabel(route.wire.to)}`} fill="none" strokeLinejoin="round" strokeLinecap="round">
                      {editing?.selection?.kind === 'wire' && editing.selection.index === index && (
                        <polyline points={points} className="stroke-primary" strokeOpacity={0.4} strokeWidth={9} />
                      )}
                      {/* A darker edge keeps pale wires visible on the paper background. */}
                      <polyline points={points} stroke="rgb(0 0 0 / 0.35)" strokeWidth={3.5} />
                      <polyline points={points} stroke={wireColour(route.wire.colour)} strokeWidth={2} />
                      {editing && (
                        // Wider than the wire, so it can be hit. The keyboard's way in is the list of connections.
                        <polyline
                          points={points}
                          data-pickable
                          className="cursor-pointer"
                          stroke="transparent"
                          strokeWidth={8}
                          pointerEvents="stroke"
                          onClick={() => editing.onSelect({ kind: 'wire', index })}
                        />
                      )}
                    </g>
                  )
                })}
                {looseEndStart && pointer && (
                  <line
                    x1={looseEndStart.x}
                    y1={looseEndStart.y}
                    x2={pointer.x}
                    y2={pointer.y}
                    className="stroke-primary"
                    strokeWidth={2}
                    strokeDasharray="5 4"
                  />
                )}
              </svg>
              {editing && placed.filter((item) => item.ready && !item.part.hidden).map((item) => (
                <PinButtons
                  key={item.part.id}
                  partId={item.part.id}
                  pins={item.pins.map((pin) => ({ name: pin.name, ...pinPoint(item, pin) }))}
                  origin={bounds}
                  // One part's pins at a time in the tab order: an Arduino Mega alone has 85.
                  reachableByTab={isSelectedPart(editing, item.part.id)}
                  wireStart={editing.wireStart}
                  disabled={editing.disabled}
                  onFocus={(pin) => canvasView.reveal({ left: pin.x, top: pin.y, width: 0, height: 0 })}
                  onChoose={(end) => { setPointer(null); editing.onChoosePin(end) }}
                />
              ))}
            </div>
          </div>
        )}
        {editing && library !== 'loading' && (
          <div className="absolute right-2 bottom-2 flex items-center gap-1 rounded-md border border-border bg-card p-1" role="group" aria-label="Zoom">
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Zoom out" disabled={!canvasView.canZoomOut} onClick={() => canvasView.zoomStep('out')}><ZoomOutIcon /></Button>
            <span className="w-11 text-center font-mono text-[12px]">{Math.round(view.scale * 100)}%</span>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Zoom in" disabled={!canvasView.canZoomIn} onClick={() => canvasView.zoomStep('in')}><ZoomInIcon /></Button>
            <Button type="button" variant="ghost" size="sm" onClick={canvasView.centre}>Centre</Button>
          </div>
        )}
      </div>
      {library === 'unavailable' && (
        <p className="mt-2 text-[13px] text-muted-foreground" role="status">The part drawings could not be loaded, so every part is shown as a labelled box.</p>
      )}
      <ConnectionList wires={diagram.wires} partIds={new Set(diagram.parts.map((part) => part.id))} editing={editing} />
    </div>
  )
}

/** The drawing of the component a part is matched to, if it has one. */
function componentDrawingFor(part: DiagramPart, drawings: ComponentDrawings): ComponentDrawing | undefined {
  return drawings.get(part.attrs[componentAttribute] ?? '')
}

function isSelectedPart(editing: DiagramEditing, partId: string): boolean {
  return editing.selection?.kind === 'part' && editing.selection.id === partId
}

function gridLines(view: View): CSSProperties {
  const layers = [{ spacing: strongGridSpacing * view.scale, colour: 'var(--border)' }]
  if (gridSpacing * view.scale >= closestGridLinesPixels) layers.push({ spacing: gridSpacing * view.scale, colour: 'var(--row)' })
  return {
    backgroundImage: layers.flatMap(({ colour }) => ['right', 'bottom'].map((side) => `linear-gradient(to ${side}, ${colour} 1px, transparent 1px)`)).join(', '),
    backgroundSize: layers.flatMap(({ spacing }) => [`${spacing}px ${spacing}px`, `${spacing}px ${spacing}px`]).join(', '),
    backgroundPosition: `${view.x}px ${view.y}px`,
  }
}

function boundsWithoutMargin(bounds: Box, margin: number): Box {
  return { left: bounds.left + margin, top: bounds.top + margin, width: bounds.width - margin * 2, height: bounds.height - margin * 2 }
}

interface PinButtonsProps {
  partId: string
  pins: PinPosition[]
  /** The top left corner of the view, in diagram coordinates. */
  origin: Box
  reachableByTab: boolean
  wireStart: WireEnd | null
  disabled: boolean
  onFocus: (pin: PinPosition) => void
  onChoose: (end: WireEnd) => void
}

/** A target on each pin of one part, above the wires so that a connected pin can still be chosen. */
function PinButtons({ partId, pins, origin, reachableByTab, wireStart, disabled, onFocus, onChoose }: PinButtonsProps) {
  return pins.map((pin, index) => {
    const isStart = wireStart?.partId === partId && wireStart.pin === pin.name
    return (
      <button
        // A drawing may have two pins with one name.
        key={`${pin.name}:${index}`}
        type="button"
        data-pickable
        className="group absolute size-[9px] -translate-1/2 cursor-crosshair rounded-full outline-none"
        style={{ left: pin.x - origin.left, top: pin.y - origin.top }}
        tabIndex={reachableByTab ? 0 : -1}
        aria-label={`Pin ${partId}:${pin.name}`}
        aria-pressed={isStart}
        disabled={disabled}
        onFocus={() => onFocus(pin)}
        onClick={() => onChoose({ partId, pin: pin.name })}
      >
        <span
          className={cn(
            'absolute inset-px rounded-full border border-primary bg-card/70 group-hover:-inset-0.5 group-hover:bg-primary group-focus-visible:-inset-0.5 group-focus-visible:bg-primary',
            isStart && '-inset-0.5 bg-primary',
          )}
        />
        <span
          className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 rounded-sm bg-foreground px-1.5 py-0.5 font-mono text-[11px] leading-tight whitespace-nowrap text-background group-hover:block group-focus-visible:block"
          aria-hidden="true"
        >
          {pin.name}
        </span>
      </button>
    )
  })
}

// Each puts the middle of the pin's dot on the pin's position, with the name inside the box.
const pinSideStyles: Record<PlaceholderPin['side'], string> = {
  left: '-ml-[3px] -translate-y-1/2',
  right: 'ml-[3px] -translate-x-full -translate-y-1/2 flex-row-reverse',
  top: '-mt-[3px] -translate-x-1/2 flex-col',
  bottom: 'mt-[3px] -translate-x-1/2 -translate-y-full flex-col-reverse',
}

function PlaceholderPart({ part, layout }: { part: DiagramPart; layout: PlaceholderLayout }) {
  return (
    <div
      // An outline takes no room, so pins are placed from the box's true edge.
      className="relative rounded-sm bg-muted leading-tight outline-1 -outline-offset-1 outline-foreground/60 outline-dashed"
      data-placeholder-for={part.type}
      style={{ width: layout.width, height: layout.height, paddingTop: layout.headerTop }}
    >
      <p className="truncate px-2 pt-1.5 text-[12px] font-semibold">{typeLabel(part.type)}</p>
      <p className="truncate px-2 font-mono text-[10px] text-muted-foreground">{part.id} · no drawing</p>
      {layout.pins.map((pin) => (
        <span
          key={pin.name}
          className={cn('absolute flex items-center gap-1 font-mono text-[10px] whitespace-nowrap', pinSideStyles[pin.side])}
          style={{ left: pin.x, top: pin.y }}
          data-pin-side={pin.side}
        >
          <span className="size-1.5 rounded-full border border-foreground bg-card" />
          {pin.name}
        </span>
      ))}
    </div>
  )
}

interface PartDrawingProps {
  part: DiagramPart
  onMeasured: (measurement: Measurement) => void
}

/** Mounts one library drawing and reports its size and pin positions once it has rendered. */
function PartDrawing({ part, onMeasured }: PartDrawingProps) {
  const holder = useRef<HTMLDivElement>(null)
  const report = useRef(onMeasured)
  useEffect(() => { report.current = onMeasured })
  // The parent keys this component by id, type and attrs, so one mount is one drawing.
  const mounted = useRef(part)

  useEffect(() => {
    const element = holder.current
    if (!element) return
    let cancelled = false
    // Built by hand rather than as JSX so that only vetted attributes ever reach the element.
    const drawing = createDrawing(mounted.current.type, mounted.current.attrs)
    drawing.setAttribute('aria-label', `${typeLabel(mounted.current.type)} ${mounted.current.id}`)
    element.replaceChildren(drawing)
    void readPins(drawing).then((pins) => {
      if (cancelled) return
      report.current({ width: element.offsetWidth, height: element.offsetHeight, pins })
    })
    return () => {
      cancelled = true
      element.replaceChildren()
    }
  }, [])

  return <div ref={holder} className="w-max" data-drawing-for={part.type} />
}

interface ConnectionListProps {
  wires: DiagramWire[]
  partIds: Set<string>
  editing?: DiagramEditing
}

/** The wires as text: what to follow at the bench, and what a screen reader gets. */
function ConnectionList({ wires, partIds, editing }: ConnectionListProps) {
  if (wires.length === 0) return <p className="mt-3 text-[13.5px] text-muted-foreground">No wires yet.</p>
  return (
    <div className="mt-3">
      <h3 className="text-[13px] font-semibold">Connections</h3>
      <ul className="mt-1.5 grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {wires.map((wire, index) => {
          const missing = [wire.from, wire.to].find((end) => end.partId !== serialMonitorId && !partIds.has(end.partId))
          const description = (
            <>
              <span className="size-2.5 shrink-0 rounded-full border border-foreground/40" style={{ backgroundColor: wireColour(wire.colour) }} aria-hidden="true" />
              <span className="min-w-0 wrap-break-word">
                {endLabel(wire.from)} <span aria-hidden="true">→</span><span className="sr-only">to</span> {endLabel(wire.to)}
                {missing && <span className="font-sans text-destructive"> (no part called {missing.partId})</span>}
              </span>
            </>
          )
          if (!editing) return <li key={index} className="flex min-w-0 items-center gap-2 font-mono text-[12.5px]">{description}</li>
          const selected = editing.selection?.kind === 'wire' && editing.selection.index === index
          return (
            <li key={index} className="min-w-0 font-mono text-[12.5px]">
              <button
                type="button"
                className={cn('flex w-full min-w-0 items-center gap-2 rounded-sm px-1.5 py-1 text-left outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary', selected && 'bg-muted font-semibold')}
                aria-pressed={selected}
                onClick={() => editing.onSelect({ kind: 'wire', index })}
              >
                {description}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
