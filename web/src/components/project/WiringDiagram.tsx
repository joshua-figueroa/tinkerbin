import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { LoadingStatus } from '@/components/LoadingStatus'
import { serialMonitorId } from '@/lib/wokwi/diagram'
import type { Diagram, DiagramPart, DiagramWire, WireEnd } from '@/lib/wokwi/diagram'
import { createDrawing, hasDrawingFor, loadWokwiElements, readPins } from '@/lib/wokwi/elements'
import { boundsOf, placeholderLayout, rotateAround, rotatedCorners, wireColour, wirePoints } from '@/lib/wokwi/geometry'
import type { Box, PinPosition, Point } from '@/lib/wokwi/geometry'

interface WiringDiagramProps {
  diagram: Diagram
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
  /** False while a drawing is still being measured. */
  ready: boolean
  width: number
  height: number
  pins: PinPosition[]
  /** Pins the wires name that the drawing doesn't have. They are listed under the drawing. */
  unknownPins: PinPosition[]
}

const diagramMargin = 24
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

function typeLabel(type: string): string {
  return type.replace(/^wokwi-/, '') || 'unknown part'
}

/**
 * Draws a Wokwi diagram: each part at its position and every wire between pins. It is a picture
 * only, with no simulation and no editing. Parts the drawing library doesn't know appear as
 * labelled boxes, so nothing in the file goes missing.
 */
export function WiringDiagram({ diagram }: WiringDiagramProps) {
  const [library, setLibrary] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [measurements, setMeasurements] = useState<Record<string, Measurement>>({})
  const [availableWidth, setAvailableWidth] = useState(0)
  const frame = useRef<HTMLDivElement>(null)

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
    setAvailableWidth(element.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setAvailableWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const placed = useMemo<PlacedPart[]>(() => {
    if (library === 'loading') return []
    const namedPins = pinNamesByPart(diagram.wires)
    return diagram.parts.map((part) => {
      const wanted = namedPins.get(part.id) ?? []
      if (library === 'unavailable' || !hasDrawingFor(part.type)) {
        const layout = placeholderLayout(wanted)
        return { part, kind: 'placeholder', ready: true, width: layout.width, height: layout.height, pins: layout.pins, unknownPins: [] }
      }
      const measurement = measurements[measurementKey(part)]
      if (!measurement) return { part, kind: 'drawing', ready: false, width: 0, height: 0, pins: [], unknownPins: [] }
      const unknownPins = wanted
        .filter((name) => !measurement.pins.some((pin) => pin.name === name))
        .map((name, index) => ({ name, x: 6, y: measurement.height + 12 + index * unknownPinSpacing }))
      return { part, kind: 'drawing', ready: true, ...measurement, unknownPins }
    })
  }, [diagram, library, measurements])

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
    if (!pin) return null
    const centre = { x: item.part.left + item.width / 2, y: item.part.top + item.height / 2 }
    return rotateAround({ x: item.part.left + pin.x, y: item.part.top + pin.y }, centre, item.part.rotate)
  }

  const routes = diagram.wires.map((wire) => {
    const from = positionOf(wire.from)
    const to = positionOf(wire.to)
    return { wire, points: from && to ? wirePoints(from, to, wire.instructions) : null }
  })

  const bounds = boundsOf(
    [
      ...routes.flatMap((route) => route.points ?? []),
      // A turned part covers a different area from its unturned box.
      ...placed.flatMap((item) => rotatedCorners({ left: item.part.left, top: item.part.top, width: item.width, height: item.height }, item.part.rotate)),
    ],
    placed.map(boxOf),
    diagramMargin,
  )
  const scale = availableWidth > 0 && bounds.width > availableWidth ? availableWidth / bounds.width : 1

  const partCount = diagram.parts.length
  const wireCount = diagram.wires.length
  const summary = `Wiring diagram with ${partCount} ${partCount === 1 ? 'part' : 'parts'} and ${wireCount} ${wireCount === 1 ? 'wire' : 'wires'}`

  return (
    <div>
      <div
        ref={frame}
        className="overflow-hidden rounded-md border border-border bg-card"
        role={library === 'loading' ? undefined : 'img'}
        aria-label={library === 'loading' ? undefined : summary}
        style={{ height: library === 'loading' ? 120 : bounds.height * scale }}
      >
        {library === 'loading' ? (
          <LoadingStatus label="Loading part drawings…" className="p-4 text-[13.5px]" />
        ) : (
          <div
            // Parts can react to clicks and keys in a simulator. Here they are a picture.
            inert
            className="relative origin-top-left"
            style={{ width: bounds.width, height: bounds.height, transform: `scale(${scale})` }}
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
                {item.kind === 'placeholder' ? (
                  <PlaceholderPart item={item} />
                ) : (
                  <PartDrawing
                    part={item.part}
                    onMeasured={(measurement) => setMeasurements((current) => ({ ...current, [measurementKey(item.part)]: measurement }))}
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
              className="pointer-events-none absolute top-0 left-0"
              width={bounds.width}
              height={bounds.height}
              viewBox={`${bounds.left} ${bounds.top} ${bounds.width} ${bounds.height}`}
            >
              {routes.map((route, index) => {
                if (!route.points) return null
                const points = route.points.map((point) => `${point.x},${point.y}`).join(' ')
                return (
                  <g key={index} data-wire={`${endLabel(route.wire.from)} ${endLabel(route.wire.to)}`} fill="none" strokeLinejoin="round" strokeLinecap="round">
                    {/* A darker edge keeps pale wires visible on the paper background. */}
                    <polyline points={points} stroke="rgb(0 0 0 / 0.35)" strokeWidth={3.5} />
                    <polyline points={points} stroke={wireColour(route.wire.colour)} strokeWidth={2} />
                  </g>
                )
              })}
            </svg>
          </div>
        )}
      </div>
      {library === 'unavailable' && (
        <p className="mt-2 text-[13px] text-muted-foreground" role="status">The part drawings could not be loaded, so every part is shown as a labelled box.</p>
      )}
      <ConnectionList wires={diagram.wires} partIds={new Set(diagram.parts.map((part) => part.id))} />
    </div>
  )
}

function PlaceholderPart({ item }: { item: PlacedPart }) {
  return (
    <div
      className="relative rounded-sm border border-dashed border-foreground/60 bg-muted leading-tight"
      data-placeholder-for={item.part.type}
      style={{ width: item.width, height: item.height }}
    >
      <p className="truncate px-2 pt-1.5 text-[12px] font-semibold">{typeLabel(item.part.type)}</p>
      <p className="truncate px-2 font-mono text-[10px] text-muted-foreground">{item.part.id} · no drawing</p>
      {item.pins.map((pin) => (
        <span
          key={pin.name}
          className="absolute flex -translate-y-1/2 items-center gap-1 font-mono text-[10px] whitespace-nowrap"
          style={{ left: -3, top: pin.y }}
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
}

/** The wires as text: what to follow at the bench, and what a screen reader gets. */
function ConnectionList({ wires, partIds }: ConnectionListProps) {
  if (wires.length === 0) return <p className="mt-3 text-[13.5px] text-muted-foreground">No wires yet.</p>
  return (
    <div className="mt-3">
      <h3 className="text-[13px] font-semibold">Connections</h3>
      <ul className="mt-1.5 grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {wires.map((wire, index) => {
          const missing = [wire.from, wire.to].find((end) => end.partId !== serialMonitorId && !partIds.has(end.partId))
          return (
            <li key={index} className="flex min-w-0 items-center gap-2 font-mono text-[12.5px]">
              <span className="size-2.5 shrink-0 rounded-full border border-foreground/40" style={{ backgroundColor: wireColour(wire.colour) }} aria-hidden="true" />
              <span className="min-w-0 wrap-break-word">
                {endLabel(wire.from)} <span aria-hidden="true">→</span><span className="sr-only">to</span> {endLabel(wire.to)}
                {missing && <span className="font-sans text-destructive"> (no part called {missing.partId})</span>}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
