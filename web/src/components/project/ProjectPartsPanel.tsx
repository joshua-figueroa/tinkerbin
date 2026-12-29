import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { XIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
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
import { useRowMotion } from '@/hooks/useRowMotion'
import { errorMessage } from '@/lib/projectLabels'
import { cn } from '@/lib/utils'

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
const radioClass = 'flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-3 text-sm has-checked:border-primary has-checked:bg-muted'
// One set of columns for the headings, the rows and the add form, so they line up.
const columnsClass = 'grid grid-cols-[6px_minmax(0,1fr)_4.5rem_4rem] gap-x-3 pr-3 md:grid-cols-[6px_minmax(0,2fr)_minmax(0,1fr)_4rem_5rem_4.5rem_5.5rem]'
const stripClass = 'h-[34px] items-center border-row bg-header text-[12.5px] font-semibold text-muted-foreground'
const appearClass = 'animate-in fade-in duration-200'
const radioInputClass = 'accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

// The part that failed can be a long way down the list from the alert.
function scrollToAlert(alert: HTMLElement | null) {
  alert?.scrollIntoView({ block: 'nearest' })
}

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

  const list = useRef<HTMLDivElement>(null)
  useRowMotion(list, [...inventoryParts.map((part) => part.id), 'to-buy', ...purchases.map((part) => part.id)].join())

  function rowProps(part: ProjectPart) {
    return {
      part,
      busy,
      onChangeQuantity: (quantity: number) => attempt((version) => changeProjectPart(project.id, version, part.id, { quantity })),
      onRemove: () => attempt((version) => removeProjectPart(project.id, version, part.id)),
    }
  }

  return (
    <section aria-label="Parts list">
      {inventoryParts.length > 0 && (
        <div className="mb-2 flex min-h-[34px] flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h2 id="project-inventory-parts" className="text-sm font-semibold">From your inventory</h2>
            <p className="text-[13px] text-muted-foreground">{stockSummary(inventoryParts.length, holdsParts, hasOutstanding)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {hasOutstanding && (
              <Button type="button" className={`cursor-pointer ${appearClass}`} disabled={busy} onClick={() => void attempt((version) => takeProjectParts(project.id, version))}>
                {holdsParts ? 'Take remaining parts' : 'Take parts from stock'}
              </Button>
            )}
            {holdsParts && (
              <Button type="button" variant="outline" className={`cursor-pointer ${appearClass}`} disabled={busy} onClick={() => void attempt((version) => returnProjectParts(project.id, version))}>
                Return parts to stock
              </Button>
            )}
          </div>
        </div>
      )}

      {error && (
        <div
          ref={scrollToAlert}
          className={`mb-2 rounded-md border border-destructive/40 bg-card p-3 text-[13.5px] text-destructive ${appearClass}`}
          role="alert"
        >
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

      <div ref={list} className="relative overflow-hidden rounded-md border border-border bg-card">
        {project.parts.length === 0 && (
          <p className="px-4 py-5 text-muted-foreground">No parts yet. Add parts from your inventory, or list parts to buy.</p>
        )}

        {inventoryParts.length > 0 && (
          <>
            <div aria-hidden="true" className={cn(columnsClass, stripClass, 'border-b')}>
              <span className="col-start-2">Part</span>
              <span className="hidden md:block">Taken from</span>
              <span className="hidden text-right md:block">In stock</span>
              <span className="hidden pl-2 md:block">Held</span>
              <span>Needed</span>
            </div>
            <ul aria-labelledby="project-inventory-parts">
              {inventoryParts.map((part) => <PartRow key={part.id} {...rowProps(part)} />)}
            </ul>
          </>
        )}

        {purchases.length > 0 && (
          <>
            <div data-row="to-buy" className={cn(columnsClass, stripClass, 'border-b', inventoryParts.length > 0 && 'border-t')}>
              <h2 id="project-purchases" className="col-start-2">To buy</h2>
              <span aria-hidden="true" className="md:col-start-6">Needed</span>
            </div>
            <ul aria-labelledby="project-purchases">
              {purchases.map((part) => (
                <PartRow
                  key={part.id}
                  {...rowProps(part)}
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
          </>
        )}

        <AddPartForm
          busy={busy}
          components={unlistedComponents}
          componentsLoading={componentsQuery.isPending}
          componentsFailed={componentsQuery.isError}
          onAdd={(input) => attempt((version) => addProjectPart(project.id, version, input))}
        />
      </div>
    </section>
  )
}

function stockSummary(partCount: number, holdsParts: boolean, hasOutstanding: boolean): string {
  if (!holdsParts) return 'Your stock stays the same until you take the parts.'
  if (hasOutstanding) return 'Some parts still to take'
  return partCount === 1 ? '1 part, held' : `${partCount} parts, all held`
}

/** Where the held parts came from. Empty when none of those places has a name. */
function takenFromText({ taken_from: sources }: ProjectPart): string {
  if (!sources.some((source) => source.location)) return ''
  if (sources.length === 1) return sources[0]?.location ?? ''
  return sources.map((source) => `${source.quantity} ${source.location || 'no location'}`).join(', ')
}

interface PartRowProps {
  part: ProjectPart
  busy: boolean
  onChangeQuantity: (quantity: number) => Promise<boolean>
  onRemove: () => Promise<boolean>
  /** Given for a part to buy: renders the form that turns it into an inventory part. */
  inventoryForm?: (close: () => void) => ReactNode
}

function PartRow({ part, busy, onChangeQuantity, onRemove, inventoryForm }: PartRowProps) {
  const [quantityText, setQuantityText] = useState(String(part.quantity_needed))
  const [savedQuantity, setSavedQuantity] = useState(part.quantity_needed)
  const [addingToInventory, setAddingToInventory] = useState(false)
  if (savedQuantity !== part.quantity_needed) {
    setSavedQuantity(part.quantity_needed)
    setQuantityText(String(part.quantity_needed))
  }
  const quantity = parseQuantity(quantityText)
  const quantityChanged = quantityText !== String(part.quantity_needed)
  const held = part.quantity_taken > 0

  return (
    <li data-row={part.id} className="border-b border-row bg-card last:border-b-0">
      <div className={cn(columnsClass, 'min-h-10 items-center')}>
        {part.category && <CategoryBand category={part.category} className="col-start-1 row-span-2 row-start-1 md:row-span-1" />}
        <div className="col-start-2 row-start-1 min-w-0 py-1.5">
          {part.component_id ? (
            <Link
              className="rounded-sm font-medium wrap-break-word underline-offset-4 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              to="/components/$componentId"
              params={{ componentId: part.component_id }}
            >
              {part.name}
            </Link>
          ) : <p className="font-medium wrap-break-word">{part.name}</p>}
        </div>
        <div className="col-span-3 col-start-2 row-start-2 flex min-w-0 flex-wrap items-center gap-x-3 pb-2 text-[13px] text-muted-foreground md:contents">
          {inventoryForm ? (
            <div className="md:col-span-3 md:col-start-3 md:row-start-1 md:justify-self-end">
              {!addingToInventory && (
                <Button type="button" size="sm" variant="outline" className={`cursor-pointer ${appearClass}`} aria-label={`Add ${part.name} to inventory`} onClick={() => setAddingToInventory(true)}>
                  Add to inventory
                </Button>
              )}
            </div>
          ) : <StockCells part={part} />}
        </div>
        <Input
          className={`col-start-3 row-start-1 mt-1.5 h-8 px-2 md:col-start-6 md:mt-0 ${numberClass}`}
          type="number"
          min={Math.max(1, part.quantity_taken)}
          max={100000}
          aria-label={`Needed quantity for ${part.name}`}
          aria-invalid={quantity === undefined}
          value={quantityText}
          onChange={(event) => setQuantityText(event.currentTarget.value)}
        />
        <div className="col-start-4 row-start-1 mt-1.5 flex justify-end md:col-start-7 md:mt-0">
          {quantityChanged ? (
            <Button
              key="update"
              type="button"
              size="sm"
              className={`cursor-pointer ${appearClass}`}
              disabled={busy || quantity === undefined}
              aria-label={`Update ${part.name}`}
              onClick={() => { if (quantity !== undefined) void onChangeQuantity(quantity) }}
            >
              Update
            </Button>
          ) : (
            // A disabled button gets no pointer events, so the reason has to sit outside it.
            <span key="remove" className={held ? 'cursor-not-allowed' : undefined} title={held ? 'Return parts to stock before removing this part' : undefined}>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className={`cursor-pointer text-muted-foreground ${appearClass}`}
                disabled={busy || held}
                aria-label={`Remove ${part.name}`}
                onClick={() => void onRemove()}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </span>
          )}
        </div>
      </div>
      {inventoryForm && addingToInventory && <div className={appearClass}>{inventoryForm(() => setAddingToInventory(false))}</div>}
    </li>
  )
}

/** Columns on a wide screen, where the headings name them. On a phone, a line under the part's name with its own labels. */
function StockCells({ part }: { part: ProjectPart }) {
  const takenFrom = takenFromText(part)
  const held = part.quantity_taken > 0
  const noValue = <span aria-hidden="true" className="hidden md:inline">—</span>

  return (
    <>
      <span className={cn('order-last max-w-full truncate md:order-none md:col-start-3 md:row-start-1', numberClass, takenFrom && 'text-foreground')} title={takenFrom || undefined}>
        {takenFrom ? <><span className="sr-only">Taken from </span>{takenFrom}</> : noValue}
      </span>
      <span className="md:col-start-4 md:row-start-1 md:text-right">
        <span className="md:sr-only">In stock </span>
        <span className={`${numberClass} text-foreground`}>{part.in_stock}</span>
      </span>
      <span className="flex flex-wrap gap-x-3 font-semibold md:col-start-5 md:row-start-1 md:pl-2">
        {held && (
          <span key={part.quantity_taken} className={`whitespace-nowrap text-primary ${appearClass}`}>
            <span className="md:sr-only">Holding </span>{part.quantity_taken} of {part.quantity_needed}
          </span>
        )}
        {part.short > 0 && <span className="whitespace-nowrap text-destructive">Short <span className={numberClass}>{part.short}</span></span>}
        {!held && part.short === 0 && noValue}
      </span>
    </>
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
    <form data-row="add-part" className={cn(columnsClass, 'items-start gap-y-2 border-t border-border bg-header py-2.5')} onSubmit={submit}>
      <div className="col-span-3 col-start-2 flex flex-wrap items-start gap-2 md:col-span-4 md:col-start-2">
        <fieldset>
          <legend className="sr-only">Add a part</legend>
          <div className="flex gap-2">
            <label className={radioClass}>
              <input className={radioInputClass} type="radio" name="part-source" checked={source === 'inventory'} onChange={() => setSource('inventory')} />
              In my inventory
            </label>
            <label className={radioClass}>
              <input className={radioInputClass} type="radio" name="part-source" checked={source === 'buy'} onChange={() => setSource('buy')} />
              To buy
            </label>
          </div>
        </fieldset>
        <div key={source} className={`flex min-w-0 flex-[1_1_14rem] flex-col gap-1 ${appearClass}`}>
          {source === 'inventory' ? (
            <>
              <Label className="sr-only" htmlFor="new-part-component">Component</Label>
              <ComponentSelect id="new-part-component" components={components} value={componentId} onChange={setComponentId} />
              {componentsLoading && <LoadingStatus label="Loading inventory…" className="text-[13px]" />}
              {componentsFailed && <p className="text-[13px] text-destructive">Could not load your inventory.</p>}
              {!componentsLoading && !componentsFailed && components.length === 0 && (
                <p className="text-[13px] text-muted-foreground">Every component in your inventory is already on this list.</p>
              )}
            </>
          ) : (
            <>
              <Label className="sr-only" htmlFor="new-part-name">Part name</Label>
              <Input id="new-part-name" placeholder="Part name" maxLength={120} value={name} onChange={(event) => setName(event.currentTarget.value)} />
            </>
          )}
        </div>
      </div>
      <Label className="sr-only" htmlFor="new-part-quantity">Quantity</Label>
      <Input
        id="new-part-quantity"
        className={`col-start-2 w-[4.5rem] px-2 md:col-start-6 md:w-full ${numberClass}`}
        type="number"
        min={1}
        max={100000}
        aria-invalid={quantity === undefined}
        value={quantityText}
        onChange={(event) => setQuantityText(event.currentTarget.value)}
      />
      <Button type="submit" className="col-span-2 col-start-3 h-9 cursor-pointer px-2.5 md:col-span-1 md:col-start-7" disabled={busy || !ready}>Add part</Button>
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
          <label className={radioClass}>
            <input className={radioInputClass} type="radio" name={`${prefix}-mode`} checked={mode === 'create'} onChange={() => setMode('create')} />
            Create a new component
          </label>
          <label className={radioClass}>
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
