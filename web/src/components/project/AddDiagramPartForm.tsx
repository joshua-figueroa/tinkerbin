import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { addProjectPart, changeProjectPart, listComponents } from '@/api/client'
import type { Project } from '@/api/types'
import type { ComponentDrawings } from '@/components/project/WiringDiagram'
import { LoadingStatus } from '@/components/LoadingStatus'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { errorMessage } from '@/lib/projectLabels'
import { attributesFor, breadboards, guessDrawing, labelledBox, partDrawings } from '@/lib/wokwi/catalogue'
import { componentAttribute, countPartsByComponent, pinNamesAttribute, splitPinNames } from '@/lib/wokwi/diagram'
import type { Diagram } from '@/lib/wokwi/diagram'
import { slugFrom } from '@/lib/wokwi/edit'

const ownDrawing = 'own-drawing'

export interface ChosenPart {
  type: string
  attrs: Record<string, string>
}

interface AddDiagramPartFormProps {
  project: Project
  /** The diagram so far, which says how many of each project part are already on it. */
  diagram: Diagram
  drawings: ComponentDrawings
  disabled: boolean
  /** Runs one write with the project's current version. Resolves to nothing if the version was stale. */
  write: (request: (version: number) => Promise<Project>) => Promise<Project | undefined>
  onAdd: (part: ChosenPart) => void
  onCancel: () => void
}

/** Something that can go on the diagram: a line of the parts list, a component not on it yet, or a breadboard. */
interface PartOption {
  key: string
  name: string
  partNumber: string
  /** Null for a part to buy and for a plain breadboard. */
  componentId: string | null
  source:
    | { kind: 'project'; partId: string; quantityNeeded: number; onDiagram: number }
    | { kind: 'inventory'; quantity: number }
    | { kind: 'breadboard'; type: string }
}

/**
 * Chooses a part for the diagram and how it is drawn. A component that is not in the project yet
 * joins its parts list as well, so the diagram never uses something the list doesn't have.
 */
export function AddDiagramPartForm({ project, diagram, drawings, disabled, write, onAdd, onCancel }: AddDiagramPartFormProps) {
  const componentsQuery = useQuery({ queryKey: ['components', '', undefined], queryFn: () => listComponents() })
  const [chosenKey, setChosenKey] = useState('')
  // Empty until the user overrules the suggestion.
  const [chosenDrawing, setChosenDrawing] = useState('')
  const [pinText, setPinText] = useState('')
  const [needsOneMore, setNeedsOneMore] = useState(false)
  const [error, setError] = useState('')

  const components = componentsQuery.data ?? []
  const onDiagram = countPartsByComponent(diagram.parts)
  const listedComponentIds = new Set(project.parts.map((part) => part.component_id))
  const projectOptions = project.parts.map<PartOption>((part) => ({
    key: `project:${part.id}`,
    name: part.name,
    partNumber: components.find((component) => component.id === part.component_id)?.part_number ?? '',
    componentId: part.component_id,
    source: { kind: 'project', partId: part.id, quantityNeeded: part.quantity_needed, onDiagram: onDiagram.get(part.component_id ?? '') ?? 0 },
  }))
  const inventoryOptions = components.filter((component) => !listedComponentIds.has(component.id)).map<PartOption>((component) => ({
    key: `inventory:${component.id}`,
    name: component.name,
    partNumber: component.part_number,
    componentId: component.id,
    source: { kind: 'inventory', quantity: component.quantity },
  }))
  const breadboardOptions = breadboards.map<PartOption>(({ type, label }) => ({ key: type, name: label, partNumber: '', componentId: null, source: { kind: 'breadboard', type } }))
  const chosen = [...projectOptions, ...inventoryOptions, ...breadboardOptions].find((option) => option.key === chosenKey)

  const isBreadboard = chosen?.source.kind === 'breadboard'
  const suggestedDrawing = chosen ? guessDrawing(chosen.name, chosen.partNumber) : labelledBox
  const componentDrawing = drawings.get(chosen?.componentId ?? '')
  const drawing = chosenDrawing || (componentDrawing ? ownDrawing : suggestedDrawing)
  const needsPins = chosen !== undefined && (isBreadboard || drawing === labelledBox)
  const pinNames = splitPinNames(pinText)
  const ready = chosen !== undefined && (!needsPins || pinNames.length > 0)

  function choose(key: string) {
    setChosenKey(key)
    setChosenDrawing('')
    setPinText('')
    setNeedsOneMore(false)
    setError('')
  }

  /** Brings the parts list up to date first. Returns whether the part can go on the diagram. */
  async function updatePartsList({ source, componentId }: PartOption): Promise<boolean> {
    if (source.kind === 'inventory' && componentId !== null) {
      return (await write((version) => addProjectPart(project.id, version, { component_id: componentId, quantity: 1 }))) !== undefined
    }
    if (source.kind === 'project' && needsOneMore) {
      return (await write((version) => changeProjectPart(project.id, version, source.partId, { quantity: source.quantityNeeded + 1 }))) !== undefined
    }
    return true
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready || disabled) return
    setError('')
    try {
      if (!(await updatePartsList(chosen))) return
    } catch (writeError) {
      setError(errorMessage(writeError, 'Unable to change the parts list'))
      return
    }
    // What the part falls back to if the component's own drawing is removed later.
    const drawnAs = drawing === ownDrawing ? suggestedDrawing : drawing
    const attrs = needsPins ? { [pinNamesAttribute]: pinNames.join(',') } : attributesFor(drawnAs, `${chosen.name} ${chosen.partNumber}`)
    // A matched part shows its component's drawing, so choosing another one here means no match.
    if (chosen.componentId !== null && (drawing === ownDrawing || !componentDrawing)) attrs[componentAttribute] = chosen.componentId
    const type = chosen.source.kind === 'breadboard' ? chosen.source.type : drawnAs === labelledBox ? slugFrom(chosen.name) : drawnAs
    onAdd({ type, attrs })
  }

  return (
    <form className="space-y-3 rounded-md border border-border bg-card p-4" aria-label="Add a part to the diagram" onSubmit={(event) => void submit(event)}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-[1_1_14rem] flex-col gap-1.5">
          <Label htmlFor="diagram-part">Part</Label>
          <Select value={chosenKey} onValueChange={choose}>
            <SelectTrigger className="w-full" id="diagram-part"><SelectValue placeholder="Choose a part" /></SelectTrigger>
            <SelectContent position="popper" align="start">
              <PartOptions label="In this project" options={projectOptions} />
              <PartOptions label="From your inventory" options={inventoryOptions} />
              <PartOptions label="Breadboards" options={breadboardOptions} />
            </SelectContent>
          </Select>
        </div>
        {chosen && !isBreadboard && (
          <div className="flex min-w-0 flex-[1_1_14rem] flex-col gap-1.5">
            <Label htmlFor="diagram-part-drawing">Drawn as</Label>
            <Select value={drawing} onValueChange={setChosenDrawing}>
              <SelectTrigger className="w-full" id="diagram-part-drawing"><SelectValue /></SelectTrigger>
              <SelectContent position="popper" align="start">
                {componentDrawing && <SelectItem value={ownDrawing}>Its own drawing</SelectItem>}
                <SelectItem value={labelledBox}>Labelled box (you name the pins)</SelectItem>
                {partDrawings.map(({ type, label }) => <SelectItem key={type} value={type}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      {componentsQuery.isPending && <LoadingStatus label="Loading inventory…" className="text-[13px]" />}
      {componentsQuery.isError && <p className="text-[13px] text-destructive">Could not load your inventory.</p>}

      {needsPins && (
        <div className="flex max-w-md flex-col gap-1.5">
          <Label htmlFor="diagram-part-pins">Pins</Label>
          <Input
            id="diagram-part-pins"
            className="font-mono text-[12.5px]"
            placeholder={isBreadboard ? 'tp.1, tn.1, 1t.a' : 'VCC, GND, OUT'}
            aria-describedby="diagram-part-pins-help"
            value={pinText}
            onChange={(event) => setPinText(event.currentTarget.value)}
          />
          <p className="text-[13px] text-muted-foreground" id="diagram-part-pins-help">
            {isBreadboard ? 'The holes you will use, separated by commas. ' : 'As printed on the part, separated by commas. '}
            You can add more later.
          </p>
        </div>
      )}

      {chosen?.source.kind === 'inventory' && (
        <p className="text-[13px] text-muted-foreground">This also adds it to the project's parts list. Stock changes only when you take parts.</p>
      )}
      {chosen?.source.kind === 'project' && (
        <label className="flex w-fit cursor-pointer items-center gap-2 text-[13.5px]">
          <input
            className="accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            type="checkbox"
            checked={needsOneMore}
            onChange={(event) => setNeedsOneMore(event.currentTarget.checked)}
          />
          This is an extra one: raise the parts list from {chosen.source.quantityNeeded} to {chosen.source.quantityNeeded + 1}
        </label>
      )}
      {error && <p className="text-[13px] text-destructive" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={disabled || !ready}>Add to diagram</Button>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}

function PartOptions({ label, options }: { label: string; options: PartOption[] }) {
  if (options.length === 0) return null
  return (
    <SelectGroup>
      <SelectLabel>{label}</SelectLabel>
      {options.map((option) => (
        // A project part that is all on the diagram can't go on again: that would double it.
        <SelectItem
          key={option.key}
          value={option.key}
          disabled={option.source.kind === 'project' && option.source.onDiagram >= option.source.quantityNeeded}
        >
          {option.name}
          {option.source.kind === 'project' && option.source.onDiagram > 0 && (
            <span className="font-mono text-[12.5px] text-muted-foreground">{option.source.onDiagram} of {option.source.quantityNeeded} on the diagram</span>
          )}
          {option.source.kind === 'inventory' && <span className="font-mono text-[12.5px] text-muted-foreground">×{option.source.quantity}</span>}
        </SelectItem>
      ))}
    </SelectGroup>
  )
}
