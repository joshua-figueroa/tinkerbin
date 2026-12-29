import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import type { FormEvent } from 'react'
import {
  addProjectPart,
  addProjectPartToInventory,
  changeProjectPart,
  listCategories,
  listComponents,
  removeProjectPart,
  returnProjectParts,
  shortPartsFrom,
  takeProjectParts,
} from '@/api/client'
import type { Category, Component, Project, ProjectPart, ShortPart } from '@/api/types'
import { LoadingStatus } from '@/components/LoadingStatus'
import { CategoryBand } from '@/components/CategoryBand'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { errorMessage } from '@/lib/projectLabels'

interface ProjectPartsPanelProps {
  project: Project
  /** True while any write to the project is in flight. Every write control is disabled then. */
  busy: boolean
  /** Runs one write with the project's current version. Resolves to nothing if the version was stale. */
  write: (request: (version: number) => Promise<Project>) => Promise<Project | undefined>
}

interface PanelError {
  message: string
  shortParts: ShortPart[]
}

// Fields stack with `gap`, not sibling margins: a Radix select renders a hidden native select
// after its trigger, and a margin there would lift the trigger off its neighbours' baseline.
const numberClass = 'font-mono text-[12.5px] tracking-[-0.01em]'
const radioClass = 'flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm has-checked:border-primary has-checked:bg-muted'
const radioInputClass = 'accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

function parseQuantity(text: string): number | undefined {
  const quantity = Number(text)
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= 100000 ? quantity : undefined
}

/** The parts list: what the project needs, what is in stock, and the two buttons that move stock. */
export function ProjectPartsPanel({ project, busy, write }: ProjectPartsPanelProps) {
  const [error, setError] = useState<PanelError | null>(null)
  const componentsQuery = useQuery({ queryKey: ['components', '', undefined], queryFn: () => listComponents() })

  const inventoryParts = project.parts.filter((part) => part.component_id !== null)
  const purchases = project.parts.filter((part) => part.component_id === null)
  const holdsParts = inventoryParts.some((part) => part.quantity_taken > 0)
  const hasOutstanding = inventoryParts.some((part) => part.quantity_needed > part.quantity_taken)
  const listedComponentIds = new Set(inventoryParts.map((part) => part.component_id))
  const unlistedComponents = (componentsQuery.data ?? []).filter((component) => !listedComponentIds.has(component.id))

  /** Runs a write and shows its failure here. Returns whether it went through. */
  async function attempt(request: (version: number) => Promise<Project>): Promise<boolean> {
    setError(null)
    try {
      return (await write(request)) !== undefined
    } catch (writeError) {
      setError({ message: errorMessage(writeError, 'Unable to change the parts list'), shortParts: shortPartsFrom(writeError) })
      return false
    }
  }

  return (
    <div className="space-y-4">
      {project.parts.length === 0 && (
        <p className="text-muted-foreground">No parts yet. Add parts from your inventory, or list parts to buy.</p>
      )}

      {inventoryParts.length > 0 && (
        <section aria-labelledby="project-inventory-parts">
          <h2 id="project-inventory-parts" className="mb-1.5 text-[13px] font-semibold text-muted-foreground">From your inventory</h2>
          <ul className="overflow-hidden rounded-md border border-border bg-card">
            {inventoryParts.map((part) => (
              <PartRow
                key={`${part.id}:${part.quantity_needed}`}
                part={part}
                busy={busy}
                onChangeQuantity={(quantity) => attempt((version) => changeProjectPart(project.id, version, part.id, { quantity }))}
                onRemove={() => attempt((version) => removeProjectPart(project.id, version, part.id))}
              />
            ))}
          </ul>
        </section>
      )}

      {purchases.length > 0 && (
        <section aria-labelledby="project-purchases">
          <h2 id="project-purchases" className="mb-1.5 text-[13px] font-semibold text-muted-foreground">To buy</h2>
          <ul className="overflow-hidden rounded-md border border-border bg-card">
            {purchases.map((part) => (
              <PartRow
                key={`${part.id}:${part.quantity_needed}`}
                part={part}
                busy={busy}
                onChangeQuantity={(quantity) => attempt((version) => changeProjectPart(project.id, version, part.id, { quantity }))}
                onRemove={() => attempt((version) => removeProjectPart(project.id, version, part.id))}
                inventoryForm={(close) => (
                  <AddToInventoryForm
                    part={part}
                    busy={busy}
                    components={unlistedComponents}
                    onCancel={close}
                    onSubmit={(input) => attempt((version) => addProjectPartToInventory(project.id, version, part.id, input))}
                  />
                )}
              />
            ))}
          </ul>
        </section>
      )}

      {error && (
        <div className="rounded-md border border-destructive/40 bg-card p-3 text-[13.5px] text-destructive" role="alert">
          <p className="font-semibold">{error.message}</p>
          {error.shortParts.length > 0 && (
            <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
              {error.shortParts.map((part) => (
                <li key={part.part_id}>{part.name}: need {part.needed}, {part.in_stock} in stock, short {part.short}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {inventoryParts.length > 0 && (
        <section className="rounded-md border border-border bg-card p-4" aria-label="Stock">
          <p className="text-[13.5px] text-muted-foreground">
            {holdsParts
              ? 'This project holds parts from stock. Returning puts back exactly what it holds.'
              : 'Saving this list does not change your stock. Taking parts does, and only if every part is available.'}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" disabled={busy || !hasOutstanding} onClick={() => void attempt((version) => takeProjectParts(project.id, version))}>
              {holdsParts && hasOutstanding ? 'Take remaining parts' : 'Take parts from stock'}
            </Button>
            {holdsParts && (
              <Button type="button" variant="outline" disabled={busy} onClick={() => void attempt((version) => returnProjectParts(project.id, version))}>
                Return parts to stock
              </Button>
            )}
          </div>
        </section>
      )}

      <AddPartForm
        busy={busy}
        components={unlistedComponents}
        componentsLoading={componentsQuery.isPending}
        componentsFailed={componentsQuery.isError}
        onAdd={(input) => attempt((version) => addProjectPart(project.id, version, input))}
      />
    </div>
  )
}

interface PartRowProps {
  part: ProjectPart
  busy: boolean
  onChangeQuantity: (quantity: number) => Promise<boolean>
  onRemove: () => Promise<boolean>
  /** Given for a part to buy: renders the form that turns it into an inventory part. */
  inventoryForm?: (close: () => void) => React.ReactNode
}

function PartRow({ part, busy, onChangeQuantity, onRemove, inventoryForm }: PartRowProps) {
  const [quantityText, setQuantityText] = useState(String(part.quantity_needed))
  const [addingToInventory, setAddingToInventory] = useState(false)
  const quantity = parseQuantity(quantityText)
  const quantityChanged = quantityText !== String(part.quantity_needed)
  const held = part.quantity_taken > 0
  const quantityId = `needed-${part.id}`

  return (
    <li className="border-b border-row last:border-b-0">
      <div className="flex items-stretch gap-3">
        {part.category ? <CategoryBand category={part.category} /> : <span className="w-1.5 flex-none" aria-hidden="true" />}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2 py-2.5 pr-3">
          <div className="min-w-0 flex-[1_1_12rem]">
            {part.component_id ? (
              <Link
                className="rounded-sm font-medium wrap-break-word underline-offset-4 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                to="/components/$componentId"
                params={{ componentId: part.component_id }}
              >
                {part.name}
              </Link>
            ) : <p className="font-medium wrap-break-word">{part.name}</p>}
            <p className="mt-0.5 flex flex-wrap gap-x-3 text-[13px] text-muted-foreground">
              {part.in_stock !== null && <span>In stock <span className={`${numberClass} text-foreground`}>{part.in_stock}</span></span>}
              {part.short > 0 && <span className="font-semibold text-destructive">Short <span className={numberClass}>{part.short}</span></span>}
              {held && <span className="font-semibold text-primary">Holding {part.quantity_taken} of {part.quantity_needed}</span>}
              {part.taken_from.some((source) => source.location) && (
                <span>
                  {part.taken_from.map((source, index) => (
                    <span key={source.location}>
                      {index > 0 && ', '}
                      <span className={numberClass}>{source.quantity}</span> from {source.location
                        ? <span className={`${numberClass} text-foreground`}>{source.location}</span>
                        : 'no location'}
                    </span>
                  ))}
                </span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[13px] text-muted-foreground" htmlFor={quantityId}>Needed</label>
            <Input
              id={quantityId}
              className={`h-8 w-20 ${numberClass}`}
              type="number"
              min={Math.max(1, part.quantity_taken)}
              max={100000}
              aria-label={`Needed quantity for ${part.name}`}
              aria-invalid={quantity === undefined}
              value={quantityText}
              onChange={(event) => setQuantityText(event.currentTarget.value)}
            />
            {quantityChanged && (
              <Button
                type="button"
                size="sm"
                disabled={busy || quantity === undefined}
                aria-label={`Update ${part.name}`}
                onClick={() => { if (quantity !== undefined) void onChangeQuantity(quantity) }}
              >
                Update
              </Button>
            )}
            {inventoryForm && !addingToInventory && (
              <Button type="button" size="sm" variant="outline" aria-label={`Add ${part.name} to inventory`} onClick={() => setAddingToInventory(true)}>
                Add to inventory
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || held}
              title={held ? 'Return parts to stock before removing this part' : undefined}
              aria-label={`Remove ${part.name}`}
              onClick={() => void onRemove()}
            >
              Remove
            </Button>
          </div>
        </div>
      </div>
      {inventoryForm && addingToInventory && inventoryForm(() => setAddingToInventory(false))}
    </li>
  )
}

interface AddPartFormProps {
  busy: boolean
  components: Component[]
  componentsLoading: boolean
  componentsFailed: boolean
  onAdd: (input: { component_id: string; quantity: number } | { name: string; quantity: number }) => Promise<boolean>
}

function AddPartForm({ busy, components, componentsLoading, componentsFailed, onAdd }: AddPartFormProps) {
  const [source, setSource] = useState<'inventory' | 'buy'>('inventory')
  const [componentId, setComponentId] = useState('')
  const [name, setName] = useState('')
  const [quantityText, setQuantityText] = useState('1')
  const quantity = parseQuantity(quantityText)
  const ready = quantity !== undefined && (source === 'inventory' ? componentId !== '' : name.trim() !== '')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready || quantity === undefined) return
    const added = await onAdd(source === 'inventory' ? { component_id: componentId, quantity } : { name: name.trim(), quantity })
    if (added) {
      setComponentId('')
      setName('')
      setQuantityText('1')
    }
  }

  return (
    <form className="space-y-3 rounded-md border border-border bg-card p-4" onSubmit={submit}>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Add a part</legend>
        <div className="flex flex-wrap gap-2">
          <label className={radioClass}>
            <input className={radioInputClass} type="radio" name="part-source" checked={source === 'inventory'} onChange={() => setSource('inventory')} />
            From my inventory
          </label>
          <label className={radioClass}>
            <input className={radioInputClass} type="radio" name="part-source" checked={source === 'buy'} onChange={() => setSource('buy')} />
            To buy
          </label>
        </div>
      </fieldset>
      <div className="flex flex-wrap items-end gap-3">
        {source === 'inventory' ? (
          <div className="flex min-w-0 flex-[1_1_14rem] flex-col gap-1.5">
            <Label htmlFor="new-part-component">Component</Label>
            <ComponentSelect id="new-part-component" components={components} value={componentId} onChange={setComponentId} />
            {componentsLoading && <LoadingStatus label="Loading inventory…" className="text-[13px]" />}
            {componentsFailed && <p className="text-[13px] text-destructive">Could not load your inventory.</p>}
            {!componentsLoading && !componentsFailed && components.length === 0 && (
              <p className="text-[13px] text-muted-foreground">Every component in your inventory is already on this list.</p>
            )}
          </div>
        ) : (
          <div className="flex min-w-0 flex-[1_1_14rem] flex-col gap-1.5">
            <Label htmlFor="new-part-name">Part name</Label>
            <Input id="new-part-name" maxLength={120} value={name} onChange={(event) => setName(event.currentTarget.value)} />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="new-part-quantity">Quantity</Label>
          <Input
            id="new-part-quantity"
            className={`w-24 ${numberClass}`}
            type="number"
            min={1}
            max={100000}
            aria-invalid={quantity === undefined}
            value={quantityText}
            onChange={(event) => setQuantityText(event.currentTarget.value)}
          />
        </div>
        <Button type="submit" disabled={busy || !ready}>Add part</Button>
      </div>
    </form>
  )
}

interface ComponentSelectProps {
  id: string
  components: Component[]
  value: string
  onChange: (componentId: string) => void
}

function ComponentSelect({ id, components, value, onChange }: ComponentSelectProps) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full" id={id}>
        <SelectValue placeholder="Choose a component" />
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        {components.map((component) => (
          <SelectItem key={component.id} value={component.id}>
            <CategoryBand category={component.category} className="h-4 self-auto" />
            {component.name}
            <span className={`${numberClass} text-muted-foreground`}>×{component.quantity}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

interface AddToInventoryFormProps {
  part: ProjectPart
  busy: boolean
  components: Component[]
  onCancel: () => void
  onSubmit: (input: { component_id: string } | { name: string; category: Category; quantity: number }) => Promise<boolean>
}

/** Turns a part to buy into an inventory part, by creating a component or linking an existing one. */
function AddToInventoryForm({ part, busy, components, onCancel, onSubmit }: AddToInventoryFormProps) {
  const categoriesQuery = useQuery({ queryKey: ['categories'], queryFn: listCategories })
  const [mode, setMode] = useState<'create' | 'link'>('create')
  const [name, setName] = useState(part.name)
  const [category, setCategory] = useState<Category>('other')
  const [quantityText, setQuantityText] = useState(String(part.quantity_needed))
  const [componentId, setComponentId] = useState('')
  const bought = Number(quantityText)
  const boughtValid = Number.isInteger(bought) && bought >= 0 && bought <= 100000 && quantityText !== ''
  const ready = mode === 'create' ? name.trim() !== '' && boughtValid : componentId !== ''
  const categories = categoriesQuery.data ?? []
  const categoryOptions = categories.includes(category) ? categories : [category, ...categories]
  const prefix = `to-inventory-${part.id}`

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready) return
    await onSubmit(mode === 'create' ? { name: name.trim(), category, quantity: bought } : { component_id: componentId })
  }

  return (
    <form className="space-y-3 border-t border-row bg-muted/50 p-4" onSubmit={submit}>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Add {part.name} to inventory</legend>
        <div className="flex flex-wrap gap-2">
          <label className={`${radioClass} bg-card`}>
            <input className={radioInputClass} type="radio" name={`${prefix}-mode`} checked={mode === 'create'} onChange={() => setMode('create')} />
            Create a new component
          </label>
          <label className={`${radioClass} bg-card`}>
            <input className={radioInputClass} type="radio" name={`${prefix}-mode`} checked={mode === 'link'} onChange={() => setMode('link')} />
            It is already in my inventory
          </label>
        </div>
      </fieldset>
      {mode === 'create' ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-0 flex-[1_1_12rem] flex-col gap-1.5">
            <Label htmlFor={`${prefix}-name`}>Component name</Label>
            <Input id={`${prefix}-name`} className="bg-card" maxLength={120} value={name} onChange={(event) => setName(event.currentTarget.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${prefix}-category`}>Category</Label>
            <Select value={category} onValueChange={(value) => setCategory(value as Category)}>
              <SelectTrigger className="w-44 overflow-hidden bg-card py-0 pl-0" id={`${prefix}-category`}>
                <span className="flex min-w-0 items-center gap-2.5 self-stretch">
                  <CategoryBand category={category} />
                  <SelectValue>{category}</SelectValue>
                </span>
              </SelectTrigger>
              <SelectContent position="popper" align="start">
                {categoryOptions.map((option) => (
                  <SelectItem key={option} value={option}>
                    <CategoryBand category={option} className="h-4 self-auto" />
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {categoriesQuery.isPending && <LoadingStatus label="Loading categories…" className="text-[13px]" />}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${prefix}-quantity`}>Quantity bought</Label>
            <Input
              id={`${prefix}-quantity`}
              className={`w-24 bg-card ${numberClass}`}
              type="number"
              min={0}
              max={100000}
              aria-invalid={!boughtValid}
              value={quantityText}
              onChange={(event) => setQuantityText(event.currentTarget.value)}
            />
          </div>
        </div>
      ) : (
        <div className="flex max-w-md flex-col gap-1.5">
          <Label htmlFor={`${prefix}-component`}>Inventory component</Label>
          <ComponentSelect id={`${prefix}-component`} components={components} value={componentId} onChange={setComponentId} />
          <p className="text-[13px] text-muted-foreground">Linking does not change that component's stock.</p>
        </div>
      )}
      <p className="text-[13px] text-muted-foreground">Nothing is taken from stock until you take parts for this project.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || !ready}>Add to inventory</Button>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}
