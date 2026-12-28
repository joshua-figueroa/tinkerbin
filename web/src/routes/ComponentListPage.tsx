import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { listCategories, listComponents } from '@/api/client'
import type { Category, Component } from '@/api/types'
import { CategoryBand } from '@/components/CategoryBand'
import { CategoryFilter } from '@/components/CategoryFilter'
import { PageTitle } from '@/components/PageTitle'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { inventorySummaryText, summarizeInventory } from '@/lib/inventorySummary'

interface ComponentListPageProps {
  q: string
  category?: Category
  onSearchChange: (query: string) => void
  onCategoryChange: (category: Category | undefined) => void
}

export function ComponentListPage({
  q,
  category,
  onSearchChange,
  onCategoryChange,
}: ComponentListPageProps) {
  const [draftQuery, setDraftQuery] = useState(q)
  const componentsQuery = useQuery({
    queryKey: ['components', q, category],
    queryFn: () => listComponents({ q, category }),
  })
  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: listCategories,
  })
  const filtered = q !== '' || category !== undefined

  useEffect(() => setDraftQuery(q), [q])
  useEffect(() => {
    if (draftQuery === q) return
    const timeout = window.setTimeout(() => onSearchChange(draftQuery.trim()), 250)
    return () => window.clearTimeout(timeout)
  }, [draftQuery, onSearchChange, q])

  function clearFilter() {
    setDraftQuery('')
    onSearchChange('')
    onCategoryChange(undefined)
  }

  const components = componentsQuery.data

  return (
    <section>
      <PageTitle className="mt-[22px]">Components</PageTitle>
      {/* The summary keeps its line while loading so the controls below do not jump. */}
      <div className="mt-1 mb-4 min-h-5">
        {components && <InventorySummaryLine components={components} filtered={filtered} />}
      </div>

      <label className="sr-only" htmlFor="component-search">Search components</label>
      <Input
        id="component-search"
        type="search"
        value={draftQuery}
        onChange={(event) => setDraftQuery(event.currentTarget.value)}
        placeholder="Search by name or part number"
      />
      <div className="mt-3 mb-4">
        <CategoryFilter categories={categoriesQuery.data ?? []} value={category} onChange={onCategoryChange} />
      </div>

      {componentsQuery.isPending && <p className="text-muted-foreground">Loading components…</p>}
      {componentsQuery.error && <p className="text-destructive" role="alert">{componentsQuery.error.message}</p>}
      {components?.length === 0 && (
        filtered ? <NoMatches onClearFilter={clearFilter} /> : <EmptyBin />
      )}
      {components && components.length > 0 && <ComponentTable components={components} />}
    </section>
  )
}

function InventorySummaryLine({ components, filtered }: { components: Component[]; filtered: boolean }) {
  const sentence = inventorySummaryText(summarizeInventory(components), filtered)
  // Splitting on a capture group keeps the numbers, at the odd indexes, so they can be emphasised.
  const parts = sentence.split(/(\d+)/)
  return (
    <p className="text-muted-foreground" data-testid="inventory-summary">
      {parts.map((part, index) => (index % 2 === 1
        ? <b className="font-semibold text-foreground" key={index}>{part}</b>
        : part))}
    </p>
  )
}

function EmptyBin() {
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-6">
      <h2 className="text-base font-bold font-stretch-[108%]">Your bin is empty</h2>
      <p className="mt-1 text-muted-foreground">Add the parts you own and they'll show up here.</p>
      <Button asChild className="mt-4">
        <Link to="/components/new">Add component</Link>
      </Button>
    </div>
  )
}

function NoMatches({ onClearFilter }: { onClearFilter: () => void }) {
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-6">
      <h2 className="text-base font-bold font-stretch-[108%]">No components match</h2>
      <Button className="mt-4" type="button" variant="outline" onClick={onClearFilter}>Clear filter</Button>
    </div>
  )
}

const detailHeadClassName = 'hidden h-[34px] px-1.5 font-medium text-muted-foreground sm:table-cell'
const detailCellClassName = 'hidden truncate px-1.5 py-0 sm:table-cell'
const monoClassName = 'font-mono text-[12.5px] tracking-[-0.01em]'

function ComponentTable({ components }: { components: Component[] }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <Table className="table-fixed text-sm">
        <colgroup>
          <col className="w-1.5" />
          <col />
          <col className="hidden w-[24%] sm:table-column" />
          <col className="hidden w-[19%] sm:table-column" />
          <col className="hidden w-[15%] sm:table-column" />
          <col className="w-[62px] sm:w-[66px]" />
        </colgroup>
        <TableHeader className="[&_tr]:border-row">
          <TableRow className="bg-header text-[12.5px] hover:bg-header">
            <TableHead className="h-[34px] p-0"><span className="sr-only">Category colour</span></TableHead>
            <TableHead className="h-[34px] pr-1.5 pl-3 font-medium text-muted-foreground">Name</TableHead>
            <TableHead className={detailHeadClassName}>Part number</TableHead>
            <TableHead className={detailHeadClassName}>Category</TableHead>
            <TableHead className={detailHeadClassName}>Location</TableHead>
            <TableHead className="h-[34px] pr-3 pl-1.5 text-right font-medium text-muted-foreground sm:pr-3.5">Qty</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {components.map((component) => <ComponentRow component={component} key={component.id} />)}
        </TableBody>
      </Table>
    </div>
  )
}

function ComponentRow({ component }: { component: Component }) {
  const phoneDetails: string[] = []
  if (component.part_number) phoneDetails.push(component.part_number)
  if (component.location) phoneDetails.push(`drawer ${component.location}`)

  return (
    // `relative` makes the row the box that the name link's overlay stretches across.
    <TableRow className="relative h-[54px] border-row hover:bg-muted/60 sm:h-[42px]">
      <TableCell className="relative p-0">
        <CategoryBand category={component.category} className="absolute inset-y-0 left-0" />
      </TableCell>
      <TableCell className="py-0 pr-1.5 pl-3">
        <Link
          className="block truncate font-semibold outline-none after:absolute after:inset-0 focus-visible:after:rounded-[3px] focus-visible:after:border focus-visible:after:border-primary focus-visible:after:ring-[3px] focus-visible:after:ring-primary/20 focus-visible:after:ring-inset"
          to="/components/$componentId"
          params={{ componentId: component.id }}
          title={component.name}
        >
          {component.name}
        </Link>
        {phoneDetails.length > 0 && (
          <span className="block truncate text-[12.5px] text-muted-foreground sm:hidden">
            {component.part_number && <span className={monoClassName}>{component.part_number}</span>}
            {component.part_number && component.location && ', '}
            {component.location && <>drawer <span className={monoClassName}>{component.location}</span></>}
          </span>
        )}
      </TableCell>
      <TableCell className={`${detailCellClassName} ${monoClassName}`}>
        {component.part_number || <span className="text-muted-foreground">—</span>}
      </TableCell>
      <TableCell className={`${detailCellClassName} text-muted-foreground`}>{component.category}</TableCell>
      <TableCell className={`${detailCellClassName} ${monoClassName}`}>
        {component.location || <span className="text-muted-foreground">—</span>}
      </TableCell>
      <TableCell className="py-0 pr-3 pl-1.5 text-right font-mono text-sm font-medium sm:pr-3.5">
        {component.quantity === 0 ? (
          <span className="-mr-1.5 inline-block rounded-[2px] border-b-2 border-warning bg-warning-surface px-1.5 pt-px">
            0<span className="sr-only">, out of stock</span>
          </span>
        ) : component.quantity}
      </TableCell>
    </TableRow>
  )
}
