import { useEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import { BrushCleaningIcon, CheckIcon, Redo2Icon, Undo2Icon } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import { Link } from '@tanstack/react-router'
import { listComponents } from '@/api/client'
import type { Project } from '@/api/types'
import { LoadingStatus } from '@/components/LoadingStatus'
import { AddDiagramPartForm } from '@/components/project/AddDiagramPartForm'
import type { ChosenPart } from '@/components/project/AddDiagramPartForm'
import { WiringDiagram } from '@/components/project/WiringDiagram'
import type { ComponentDrawings, DiagramSelection, WireEndName } from '@/components/project/WiringDiagram'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { beautify } from '@/lib/wokwi/beautify'
import { componentAttribute, countPartsByComponent, splitPinNames } from '@/lib/wokwi/diagram'
import type { Diagram, DiagramPart, DiagramWire, WireEnd } from '@/lib/wokwi/diagram'
import { addPart, addPinNames, addWire, applyArrangement, matchToComponent, movePart, moveWireEnd, recolourWire, removePart, removeWire, rotatePart } from '@/lib/wokwi/edit'
import { hasDrawingFor } from '@/lib/wokwi/elements'
import type { Box } from '@/lib/wokwi/geometry'
import type { PlacementSources } from '@/lib/wokwi/placement'

interface WiringEditorProps {
  project: Project
  drawings: ComponentDrawings
  /** The diagram.json text, which every edit rewrites. `diagram` is the same text, read. */
  text: string
  diagram: Diagram
  disabled: boolean
  onChange: (text: string) => void
  /** Asks to leave the editor: Escape with nothing picked. Whoever shows the editor decides. */
  onClose: () => void
  /** Runs one write with the project's current version. Resolves to nothing if the version was stale. */
  write: (request: (version: number) => Promise<Project>) => Promise<Project | undefined>
}

interface EditHistory {
  /** The text these steps belong to. Anything else on screen came from outside the canvas. */
  current: string
  past: string[]
  future: string[]
}

const wireColours = ['black', 'red', 'green', 'blue', 'yellow', 'orange', 'purple', 'white']
const paleWireColours = new Set(['yellow', 'orange', 'white'])
const gapBesideNewPart = 40

/** The wiring diagram as a canvas: drag parts, join pins, and add parts from the project or inventory. */
export function WiringEditor({ project, drawings, text, diagram, disabled, onChange, onClose, write }: WiringEditorProps) {
  const [selection, setSelection] = useState<DiagramSelection | null>(null)
  const [wireStart, setWireStart] = useState<WireEnd | null>(null)
  const [movingEnd, setMovingEnd] = useState<WireEndName | null>(null)
  const [adding, setAdding] = useState(false)
  const [storedHistory, setHistory] = useState<EditHistory>({ current: text, past: [], future: [] })
  const [sources, setSources] = useState<PlacementSources | null>(null)
  const [fitRequest, setFitRequest] = useState(0)
  const [buildRequest, setBuildRequest] = useState(0)
  const [building, setBuilding] = useState(false)
  const [beautifyNote, setBeautifyNote] = useState<{ about: string; message: string } | null>(null)
  const contentBounds = useRef<Box | null>(null)
  const editor = useRef<HTMLDivElement>(null)
  // Adding a part waits for the parts list to save, and the text may move on meanwhile.
  const latestText = useRef(text)
  useEffect(() => { latestText.current = text })

  // Typing in the JSON or discarding changes starts the history again.
  const history = storedHistory.current === text ? storedHistory : { current: text, past: [], future: [] }
  const selectedPart = selection?.kind === 'part' ? diagram.parts.find((part) => part.id === selection.id) : undefined
  const selectedWire = selection?.kind === 'wire' ? diagram.wires[selection.index] : undefined
  // The start may have been removed since, by undo or in the JSON.
  const activeWireStart = wireStart && diagram.parts.some((part) => part.id === wireStart.partId) ? wireStart : null
  const activeMovingEnd = selectedWire ? movingEnd : null

  function apply(edited: string) {
    if (edited === text) return
    setHistory({ current: edited, past: [...history.past, text], future: [] })
    onChange(edited)
  }

  function undo() {
    const previous = history.past.at(-1)
    if (previous === undefined || disabled) return
    setHistory({ current: previous, past: history.past.slice(0, -1), future: [text, ...history.future] })
    clearPicked()
    onChange(previous)
  }

  function redo() {
    const next = history.future.at(0)
    if (next === undefined || disabled) return
    setHistory({ current: next, past: [...history.past, text], future: history.future.slice(1) })
    clearPicked()
    onChange(next)
  }

  function beautifyDiagram() {
    if (!sources) return
    const edited = applyArrangement(text, beautify(diagram, sources))
    apply(edited)
    clearPicked()
    setFitRequest((request) => request + 1)
    if (edited !== text) setBuildRequest((request) => request + 1)
    setBeautifyNote({
      about: edited,
      message: edited === text ? 'The diagram already looks its best.' : 'Beautified. Every wire is still in the same pins, and Undo puts it all back.',
    })
  }

  function clearPicked() {
    setSelection(null)
    setWireStart(null)
    setMovingEnd(null)
  }

  function choosePin(end: WireEnd) {
    if (selection?.kind === 'wire' && activeMovingEnd) {
      setMovingEnd(null)
      apply(moveWireEnd(text, selection.index, activeMovingEnd, end))
      return
    }
    if (!activeWireStart) {
      setSelection({ kind: 'part', id: end.partId })
      setWireStart(end)
      return
    }
    setWireStart(null)
    const edited = addWire(text, activeWireStart, end)
    if (edited === text) return
    apply(edited)
    setSelection({ kind: 'wire', index: diagram.wires.length })
  }

  function removeSelected() {
    if (disabled) return
    if (selectedPart) apply(removePart(text, selectedPart.id))
    else if (selection?.kind === 'wire' && selectedWire) apply(removeWire(text, selection.index))
    else return
    clearPicked()
    // What had the focus is gone, and the next key may well be undo.
    editor.current?.focus()
  }

  function addToDiagram(part: ChosenPart) {
    const area = contentBounds.current
    const before = latestText.current
    // Under everything else, where it can't land on another part.
    const added = addPart(before, { ...part, left: area?.left ?? 0, top: diagram.parts.length > 0 && area ? area.top + area.height + gapBesideNewPart : 0 })
    setHistory({ current: added.text, past: storedHistory.current === before ? [...storedHistory.past, before] : [before], future: [] })
    onChange(added.text)
    setWireStart(null)
    setSelection({ kind: 'part', id: added.id })
    setAdding(false)
    editor.current?.focus()
  }

  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    // Forms keep their own keys: Backspace edits text there, and "r" finds an option in a list.
    if (event.target instanceof Element && event.target.closest('form, [role="combobox"], [role="listbox"]')) return
    const withCommand = event.metaKey || event.ctrlKey
    const key = event.key.toLowerCase()
    if (withCommand && key === 'z') {
      if (event.shiftKey) redo()
      else undo()
    } else if (withCommand || event.altKey) return
    else if (event.key === 'Escape') {
      // First gives up on what is picked, then on the editor itself.
      if (activeMovingEnd) setMovingEnd(null)
      else if (selection || activeWireStart) clearPicked()
      else onClose()
    }
    else if (event.key === 'Delete' || event.key === 'Backspace') removeSelected()
    else if (key === 'r' && selectedPart && !disabled) apply(rotatePart(text, selectedPart.id))
    else return
    event.preventDefault()
  }

  return (
    <div ref={editor} className="space-y-2.5 outline-none" tabIndex={-1} onKeyDown={handleKeys}>
      <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Diagram tools">
        <Button type="button" disabled={disabled || adding} onClick={() => setAdding(true)}>Add part</Button>
        <Button type="button" variant="outline" size="icon" aria-label="Undo" disabled={disabled || history.past.length === 0} onClick={undo}><Undo2Icon /></Button>
        <Button type="button" variant="outline" size="icon" aria-label="Redo" disabled={disabled || history.future.length === 0} onClick={redo}><Redo2Icon /></Button>
        <Button type="button" variant="outline" disabled={disabled || building || !sources || diagram.parts.filter((part) => !part.hidden).length < 2} onClick={beautifyDiagram}>
          <BrushCleaningIcon /> Beautify
        </Button>
      </div>

      {adding && <AddDiagramPartForm project={project} diagram={diagram} drawings={drawings} disabled={disabled} write={write} onAdd={addToDiagram} onCancel={() => setAdding(false)} />}

      {/* Tall enough for two rows on a phone, so choosing a part doesn't shift the canvas mid-drag. */}
      <div className="flex min-h-16 flex-wrap content-center items-center gap-2 text-[13.5px] sm:min-h-9" aria-live="polite">
        {activeWireStart ? (
          <>
            <p>Wiring from <span className="font-mono text-[12.5px]">{activeWireStart.partId}:{activeWireStart.pin}</span>. Choose the pin to connect it to.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => setWireStart(null)}>Cancel wire</Button>
          </>
        ) : selectedWire && activeMovingEnd ? (
          <>
            <p>Moving the end at <span className="font-mono text-[12.5px]">{selectedWire[activeMovingEnd].partId}:{selectedWire[activeMovingEnd].pin}</span>. Choose the pin to move it to.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => setMovingEnd(null)}>Cancel move</Button>
          </>
        ) : selectedPart ? (
          <PartTools
            key={selectedPart.id}
            part={selectedPart}
            project={project}
            diagram={diagram}
            drawings={drawings}
            disabled={disabled}
            onRotate={() => apply(rotatePart(text, selectedPart.id))}
            onRemove={removeSelected}
            onMatch={(componentId) => apply(matchToComponent(text, selectedPart.id, componentId))}
            onAddPins={(names) => apply(addPinNames(text, selectedPart.id, names))}
          />
        ) : selection?.kind === 'wire' && selectedWire ? (
          <WireTools
            wire={selectedWire}
            disabled={disabled}
            onRecolour={(colour) => apply(recolourWire(text, selection.index, colour))}
            onRemove={removeSelected}
          />
        ) : building ? (
          <LoadingStatus size="inline" label="Beautifying…" className="text-muted-foreground" />
        ) : beautifyNote?.about === text ? (
          <p className="text-muted-foreground">{beautifyNote.message}</p>
        ) : (
          <p className="text-muted-foreground">Drag a part to move it, or empty space to move around. To add a wire, choose a pin, then the pin it connects to. Choose a wire to bend it or move its ends.</p>
        )}
      </div>

      <WiringDiagram
        diagram={diagram}
        drawings={drawings}
        editing={{
          selection,
          wireStart: activeWireStart,
          movingEnd: activeMovingEnd,
          disabled,
          onContentBounds: (bounds) => { contentBounds.current = bounds },
          onSources: setSources,
          fitRequest,
          buildRequest,
          onBuilding: setBuilding,
          onSelect: (next) => {
            setSelection(next)
            setMovingEnd(null)
            // Choosing a part keeps the wire going, so the keyboard can reach that part's pins.
            if (next?.kind !== 'part') setWireStart(null)
          },
          onChoosePin: choosePin,
          onMovePart: (partId, position) => apply(movePart(text, partId, position)),
          onMoveEnd: (which) => { setWireStart(null); setMovingEnd(which) },
          onBendWire: (wireIndex, steps) => apply(applyArrangement(text, { positions: new Map(), steps: new Map([[wireIndex, steps]]) })),
        }}
      />
    </div>
  )
}

interface PartToolsProps {
  part: DiagramPart
  project: Project
  diagram: Diagram
  drawings: ComponentDrawings
  disabled: boolean
  onRotate: () => void
  onRemove: () => void
  onMatch: (componentId: string | null) => void
  onAddPins: (names: string[]) => void
}

const noComponent = 'none'

function PartTools({ part, project, diagram, drawings, disabled, onRotate, onRemove, onMatch, onAddPins }: PartToolsProps) {
  const componentsQuery = useQuery({ queryKey: ['components', '', undefined], queryFn: () => listComponents() })
  const componentId = part.attrs[componentAttribute] ?? ''
  const drawn = drawings.has(componentId)
  // A part can stand for a component on the project's parts list that has a drawing, as long as
  // the diagram's other parts haven't already used up how many the project needs.
  const usedElsewhere = countPartsByComponent(diagram.parts.filter((other) => other.id !== part.id))
  const choices = new Map<string, string>()
  for (const projectPart of project.parts) {
    const id = projectPart.component_id
    if (id === null || !drawings.has(id)) continue
    if (id === componentId || projectPart.quantity_needed > (usedElsewhere.get(id) ?? 0)) choices.set(id, projectPart.name)
  }
  // A match made before, to a component that has since left the parts list, still shows.
  const currentDrawing = drawings.get(componentId)
  if (currentDrawing && !choices.has(componentId)) {
    choices.set(componentId, componentsQuery.data?.find((component) => component.id === componentId)?.name ?? currentDrawing.title)
  }
  const undrawnMatch = drawn ? undefined : componentsQuery.data?.find((component) => component.id === componentId)
  const [pinText, setPinText] = useState('')
  const names = splitPinNames(pinText)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled || names.length === 0) return
    onAddPins(names)
    setPinText('')
  }

  return (
    <>
      <span className="font-mono text-[12.5px] font-semibold">{part.id}</span>
      <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onRotate}>Rotate</Button>
      <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onRemove}>Remove from diagram</Button>
      {choices.size > 0 && (
        <Select value={drawn ? componentId : noComponent} disabled={disabled} onValueChange={(value) => onMatch(value === noComponent ? null : value)}>
          <SelectTrigger size="sm" className="w-56 max-w-full" aria-label={`Component for ${part.id}`}><SelectValue /></SelectTrigger>
          <SelectContent position="popper" align="start">
            <SelectItem value={noComponent}>{drawn ? 'No component' : 'Match to component…'}</SelectItem>
            {Array.from(choices, ([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
      {undrawnMatch && !hasDrawingFor(part.type) && (
        <Link className="font-semibold text-primary underline underline-offset-2" to="/components/$componentId" params={{ componentId: undrawnMatch.id }}>
          Choose a drawing for {undrawnMatch.name}
        </Link>
      )}
      {!drawn && !hasDrawingFor(part.type) && (
        <form className="flex items-center gap-2" onSubmit={submit}>
          <Input
            className="h-7 w-40 font-mono text-[12.5px]"
            aria-label={`New pins for ${part.id}`}
            placeholder="VCC, GND"
            value={pinText}
            onChange={(event) => setPinText(event.currentTarget.value)}
          />
          <Button type="submit" size="sm" variant="outline" disabled={disabled || names.length === 0}>Add pins</Button>
        </form>
      )}
    </>
  )
}

interface WireToolsProps {
  wire: DiagramWire
  disabled: boolean
  onRecolour: (colour: string) => void
  onRemove: () => void
}

function WireTools({ wire, disabled, onRecolour, onRemove }: WireToolsProps) {
  return (
    <>
      <span className="font-mono text-[12.5px] font-semibold wrap-anywhere">{wire.from.partId}:{wire.from.pin} → {wire.to.partId}:{wire.to.pin}</span>
      <span className="flex items-center gap-2.5 px-1" role="group" aria-label="Wire colour">
        {wireColours.map((colour) => (
          <button
            key={colour}
            type="button"
            className={cn(
              'flex size-6 items-center justify-center rounded-full border border-foreground/40 outline-offset-2 outline-foreground hover:scale-110 focus-visible:outline-2 aria-pressed:outline-2 disabled:opacity-50',
              // On the wire's own colour, which is the same in both themes.
              paleWireColours.has(colour) ? 'text-black' : 'text-white',
            )}
            style={{ backgroundColor: colour }}
            aria-label={colour}
            aria-pressed={wire.colour === colour}
            disabled={disabled}
            onClick={() => onRecolour(colour)}
          >
            {wire.colour === colour && <CheckIcon className="size-3.5" strokeWidth={3} aria-hidden="true" />}
          </button>
        ))}
      </span>
      <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onRemove}>Remove wire</Button>
    </>
  )
}
