import { useEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import { Redo2Icon, Undo2Icon, ZoomInIcon, ZoomOutIcon } from 'lucide-react'
import type { Project } from '@/api/types'
import { AddDiagramPartForm } from '@/components/project/AddDiagramPartForm'
import type { ChosenPart } from '@/components/project/AddDiagramPartForm'
import { WiringDiagram } from '@/components/project/WiringDiagram'
import type { DiagramSelection } from '@/components/project/WiringDiagram'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { splitPinNames } from '@/lib/wokwi/diagram'
import type { Diagram, DiagramPart, DiagramWire, WireEnd } from '@/lib/wokwi/diagram'
import { addPart, addPinNames, addWire, movePart, recolourWire, removePart, removeWire, rotatePart } from '@/lib/wokwi/edit'
import { hasDrawingFor } from '@/lib/wokwi/elements'
import type { Box } from '@/lib/wokwi/geometry'

interface WiringEditorProps {
  project: Project
  /** The diagram.json text, which every edit rewrites. `diagram` is the same text, read. */
  text: string
  diagram: Diagram
  disabled: boolean
  onChange: (text: string) => void
  onDone: () => void
  /** Runs one write with the project's current version. Resolves to nothing if the version was stale. */
  write: (request: (version: number) => Promise<Project>) => Promise<Project | undefined>
}

interface EditHistory {
  /** The text these steps belong to. Anything else on screen came from outside the canvas. */
  current: string
  past: string[]
  future: string[]
}

const zoomLevels = [1, 1.5, 2, 3]
const wireColours = ['black', 'red', 'green', 'blue', 'yellow', 'orange', 'purple', 'white']
const gapBesideNewPart = 40

/** The wiring diagram as a canvas: drag parts, join pins, and add parts from the project or inventory. */
export function WiringEditor({ project, text, diagram, disabled, onChange, onDone, write }: WiringEditorProps) {
  const [selection, setSelection] = useState<DiagramSelection | null>(null)
  const [wireStart, setWireStart] = useState<WireEnd | null>(null)
  const [zoomIndex, setZoomIndex] = useState(0)
  const [adding, setAdding] = useState(false)
  const [storedHistory, setHistory] = useState<EditHistory>({ current: text, past: [], future: [] })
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

  function clearPicked() {
    setSelection(null)
    setWireStart(null)
  }

  function choosePin(end: WireEnd) {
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
    if (event.target instanceof Element && event.target.closest('form, [role="listbox"]')) return
    const withCommand = event.metaKey || event.ctrlKey
    const key = event.key.toLowerCase()
    if (withCommand && key === 'z') {
      if (event.shiftKey) redo()
      else undo()
    } else if (withCommand || event.altKey) return
    else if (event.key === 'Escape') clearPicked()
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
        <Button type="button" variant="outline" size="icon" aria-label="Zoom out" disabled={zoomIndex === 0} onClick={() => setZoomIndex(zoomIndex - 1)}><ZoomOutIcon /></Button>
        <Button type="button" variant="outline" size="icon" aria-label="Zoom in" disabled={zoomIndex === zoomLevels.length - 1} onClick={() => setZoomIndex(zoomIndex + 1)}><ZoomInIcon /></Button>
        <Button type="button" variant="outline" onClick={onDone}>Done editing</Button>
      </div>

      {adding && <AddDiagramPartForm project={project} disabled={disabled} write={write} onAdd={addToDiagram} onCancel={() => setAdding(false)} />}

      {/* Tall enough for two rows on a phone, so choosing a part doesn't shift the canvas mid-drag. */}
      <div className="flex min-h-16 flex-wrap content-center items-center gap-2 text-[13.5px] sm:min-h-9" aria-live="polite">
        {activeWireStart ? (
          <>
            <p>Wiring from <span className="font-mono text-[12.5px]">{activeWireStart.partId}:{activeWireStart.pin}</span>. Choose the pin to connect it to.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => setWireStart(null)}>Cancel wire</Button>
          </>
        ) : selectedPart ? (
          <PartTools
            key={selectedPart.id}
            part={selectedPart}
            disabled={disabled}
            onRotate={() => apply(rotatePart(text, selectedPart.id))}
            onRemove={removeSelected}
            onAddPins={(names) => apply(addPinNames(text, selectedPart.id, names))}
          />
        ) : selection?.kind === 'wire' && selectedWire ? (
          <WireTools
            wire={selectedWire}
            disabled={disabled}
            onRecolour={(colour) => apply(recolourWire(text, selection.index, colour))}
            onRemove={removeSelected}
          />
        ) : (
          <p className="text-muted-foreground">Drag a part to move it. To add a wire, choose a pin, then the pin it connects to.</p>
        )}
      </div>

      <WiringDiagram
        diagram={diagram}
        editing={{
          selection,
          wireStart: activeWireStart,
          disabled,
          zoom: zoomLevels[zoomIndex],
          onContentBounds: (bounds) => { contentBounds.current = bounds },
          onSelect: (next) => {
            setSelection(next)
            // Choosing a part keeps the wire going, so the keyboard can reach that part's pins.
            if (next?.kind !== 'part') setWireStart(null)
          },
          onChoosePin: choosePin,
          onMovePart: (partId, position) => apply(movePart(text, partId, position)),
        }}
      />
    </div>
  )
}

interface PartToolsProps {
  part: DiagramPart
  disabled: boolean
  onRotate: () => void
  onRemove: () => void
  onAddPins: (names: string[]) => void
}

function PartTools({ part, disabled, onRotate, onRemove, onAddPins }: PartToolsProps) {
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
      {!hasDrawingFor(part.type) && (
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
      <span className="flex items-center gap-1" role="group" aria-label="Wire colour">
        {wireColours.map((colour) => (
          <button
            key={colour}
            type="button"
            className="size-6 rounded-full border border-foreground/40 outline-offset-2 outline-primary focus-visible:outline-2 aria-pressed:outline-2 disabled:opacity-50"
            style={{ backgroundColor: colour }}
            aria-label={colour}
            aria-pressed={wire.colour === colour}
            disabled={disabled}
            onClick={() => onRecolour(colour)}
          />
        ))}
      </span>
      <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onRemove}>Remove wire</Button>
    </>
  )
}
