import { useEffect, useRef, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { componentDrawingImageUrl, listCategories, listComponentPage } from '@/api/client'
import type { Category, Component, ComponentDrawing, ComponentPage } from '@/api/types'
import { CategoryBand } from '@/components/CategoryBand'
import { CategoryFilter } from '@/components/CategoryFilter'
import { ComponentTiles } from '@/components/ComponentTiles'
import { ComponentViewSwitcher } from '@/components/ComponentViewSwitcher'
import { PlaceDrawers } from '@/components/PlaceDrawers'
import { PageTitle } from '@/components/PageTitle'
import { fadeIn } from '@/lib/motion'
import { LoadingStatus } from '@/components/LoadingStatus'
import { StockCount } from '@/components/StockCount'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useComponentDrawings } from '@/hooks/useComponentDrawings'
import { useComponentListView } from '@/lib/componentListView'
import { inventorySummaryText } from '@/lib/inventorySummary'
import { stockBreakdown } from '@/lib/stockPlaces'

/** How many components one page of the list shows. The server allows up to 100. */
export const componentsPerPage = 25

interface ComponentListPageProps {
  q: string
  category?: Category
  /** The drawer that is open in the drawers view. An empty string is the one for parts with no location. */
  place?: string
  /** The page being shown, counting from 1. */
  page: number
  onSearchChange: (query: string) => void
  onCategoryChange: (category: Category | undefined) => void
  onPlaceChange: (place: string | undefined) => void
  onPageChange: (page: number) => void
}

export function ComponentListPage({
  q,
  category,
  place,
  page,
  onSearchChange,
  onCategoryChange,
  onPlaceChange,
  onPageChange,
}: ComponentListPageProps) {
  const [draftQuery, setDraftQuery] = useState(q)
  const [view, chooseView] = useComponentListView()
  const listTopRef = useRef<HTMLDivElement>(null)
  // The other views show every place, whatever drawer the address still names.
  const openPlace = view === 'drawers' ? place : undefined
  const componentsQuery = useQuery({
    queryKey: ['components', 'page', q, category, openPlace, page],
    queryFn: async () => ({
      ...await listComponentPage({ q, category, place: openPlace, page, pageSize: componentsPerPage }),
      // Says which drawer the components came out of, as the previous page stays up while the next loads.
      fetchedFromPlace: openPlace,
    }),
    // Keeps the previous page on screen while the next one loads, so the table does not blink.
    placeholderData: keepPreviousData,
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

  const componentPage = componentsQuery.isPlaceholderData ? undefined : componentsQuery.data
  const lastPage = componentPage ? pageCount(componentPage.total_kinds) : undefined
  // A page past the end, from an old link or after deleting the last part on it, falls back to
  // the last page that has anything on it.
  useEffect(() => {
    if (lastPage !== undefined && page > lastPage) onPageChange(lastPage)
  }, [lastPage, onPageChange, page])

  // A drawer named by an old link, or emptied since, is shut.
  const openPlaceIsGone = componentPage !== undefined && openPlace !== undefined
    && !componentPage.kinds_by_place.some((drawer) => drawer.location === openPlace)
  useEffect(() => {
    if (openPlaceIsGone) onPlaceChange(undefined)
  }, [onPlaceChange, openPlaceIsGone])

  function clearFilter() {
    setDraftQuery('')
    onSearchChange('')
    onCategoryChange(undefined)
  }

  function turnToPage(nextPage: number) {
    onPageChange(nextPage)
    // The controls sit under the table, so bring the top of the new page back into view.
    listTopRef.current?.scrollIntoView({ block: 'start' })
  }

  // Unlike `componentPage`, this may be the previous page, still shown while the next one loads.
  const shown = componentsQuery.data
  const pastTheEnd = shown !== undefined && shown.components.length === 0 && shown.total_kinds > 0
  // With every drawer shut the drawers view lists nothing, and it never lists another drawer's parts.
  const listIsShown = view !== 'drawers' || (openPlace !== undefined && shown?.fetchedFromPlace === openPlace)

  return (
    <section>
      <div className="mt-8 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <PageTitle>Components</PageTitle>
        <Button asChild>
          <Link to="/components/new">Add component</Link>
        </Button>
      </div>
      {/* The summary keeps its line while loading so the controls below do not jump. */}
      <div className="mt-1.5 mb-6 min-h-5">
        {shown && <InventorySummaryLine componentPage={shown} filtered={filtered} place={shown.fetchedFromPlace} />}
      </div>

      <label className="sr-only" htmlFor="component-search">Search components</label>
      <div className="flex items-center gap-2.5">
        <Input
          id="component-search"
          type="search"
          value={draftQuery}
          onChange={(event) => setDraftQuery(event.currentTarget.value)}
          placeholder="Search by name or part number"
        />
        <ComponentViewSwitcher view={view} onChange={chooseView} />
      </div>
      <div className="mt-4 mb-6 scroll-mt-3" ref={listTopRef}>
        <CategoryFilter
          categories={categoriesQuery.data ?? []}
          value={category}
          onChange={onCategoryChange}
          counts={shown?.kinds_by_category}
        />
      </div>

      {componentsQuery.isPending && <LoadingStatus label="Loading components…" />}
      {categoriesQuery.isPending && <LoadingStatus label="Loading component categories…" className="text-[13px]" />}
      {componentsQuery.error && <p className="text-destructive" role="alert">{componentsQuery.error.message}</p>}
      {view === 'drawers' && shown && shown.kinds_by_place.length > 0 && (
        <div className="mb-6">
          <PlaceDrawers drawers={shown.kinds_by_place} openPlace={openPlace} onChange={onPlaceChange} filtered={filtered} />
          {openPlace === undefined && shown.total_kinds > 0 && (
            <p className="mt-2 text-[13px] text-muted-foreground">
              {filtered ? 'Open a drawer to see the matches in it.' : 'Open a drawer to see what’s in it.'}
            </p>
          )}
        </div>
      )}
      {shown?.total_kinds === 0 && !openPlaceIsGone && (
        filtered ? <NoMatches onClearFilter={clearFilter} /> : <EmptyBin />
      )}
      {listIsShown && shown && shown.components.length > 0 && (
        <>
          {view === 'list'
            ? <ComponentTable components={shown.components} />
            : <ComponentTiles components={shown.components} place={shown.fetchedFromPlace} />}
          <ListPagination
            page={page}
            shownCount={shown.components.length}
            totalKinds={shown.total_kinds}
            onPageChange={turnToPage}
          />
        </>
      )}
      {pastTheEnd && listIsShown && <LoadingStatus label="Loading components…" />}
    </section>
  )
}

function pageCount(totalKinds: number): number {
  return Math.max(1, Math.ceil(totalKinds / componentsPerPage))
}

interface InventorySummaryLineProps {
  componentPage: ComponentPage
  filtered: boolean
  /** The open drawer, when the totals are only what is in it. */
  place: string | undefined
}

function InventorySummaryLine({ componentPage, filtered, place }: InventorySummaryLineProps) {
  const where = place === undefined ? undefined : place === '' ? 'with no location' : `in ${place}`
  const sentence = inventorySummaryText(
    { kinds: componentPage.total_kinds, pieces: componentPage.total_pieces },
    filtered,
    where,
  )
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
      <h2 className="font-semibold">Your bin is empty</h2>
      <p className="mt-1 text-muted-foreground">Add the parts you own with “Add component” and they'll show up here.</p>
    </div>
  )
}

function NoMatches({ onClearFilter }: { onClearFilter: () => void }) {
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-6">
      <h2 className="font-semibold">No components match</h2>
      <Button className="mt-4" type="button" variant="outline" onClick={onClearFilter}>Clear filter</Button>
    </div>
  )
}

const headClassName = 'h-[34px] font-medium text-muted-foreground'
const monoClassName = 'font-mono text-[12.5px] tracking-[-0.01em]'

/**
 * The parts list. Quantity leads, as on a bill of materials, so it sits beside the name it belongs
 * to. Category and part number share a second line under the name rather than taking columns:
 * the band already carries the category, and most parts have no part number. Each part's drawing,
 * when it has one, is a small picture at the end of the row, where a row without one leaves no
 * gap between the quantity and the name.
 */
function ComponentTable({ components }: { components: Component[] }) {
  const drawings = useComponentDrawings()
  // An inventory with no drawings at all keeps the plain table, with no gap beside the names.
  const showPictures = drawings.size > 0
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <Table className="table-fixed text-sm">
        <colgroup>
          <col className="w-1.5" />
          <col className="w-[54px]" />
          <col />
          <col className="hidden w-[26%] sm:table-column" />
          {showPictures && <col className="w-12" />}
        </colgroup>
        <TableHeader className="[&_tr]:border-row">
          <TableRow className="bg-header text-[12.5px] hover:bg-header">
            <TableHead className="h-[34px] p-0"><span className="sr-only">Category colour</span></TableHead>
            <TableHead className={`${headClassName} pr-2 pl-1.5 text-right`}>Qty</TableHead>
            <TableHead className={`${headClassName} pr-1.5 pl-2`}>Name</TableHead>
            <TableHead className={`${headClassName} hidden pr-3.5 pl-1.5 sm:table-cell`}>Location</TableHead>
            {showPictures && <TableHead className="h-[34px] p-0"><span className="sr-only">Picture</span></TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {components.map((component) => (
            <ComponentRow
              component={component}
              drawing={drawings.get(component.id)}
              showPicture={showPictures}
              key={component.id}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

interface ComponentRowProps {
  component: Component
  drawing: ComponentDrawing | undefined
  /** Whether the table has a picture column. A part with no drawing leaves its cell empty. */
  showPicture: boolean
}

/** The rest are counted, and the cell's tooltip lists them all. */
const placesShownInRow = 2

function ComponentRow({ component, drawing, showPicture }: ComponentRowProps) {
  const places = component.stock.map((line) => line.location).filter(Boolean)
  return (
    // `relative` makes the row the box that the name link's overlay stretches across.
    <TableRow className={`relative h-[52px] border-row hover:bg-muted/60 ${fadeIn}`}>
      <TableCell className="relative p-0">
        <CategoryBand category={component.category} className="absolute inset-y-0 left-0" />
      </TableCell>
      <TableCell className="py-0 pr-2 pl-1.5 text-right font-mono text-sm font-medium">
        <StockCount quantity={component.quantity} emptyClassName="-mr-1.5" />
      </TableCell>
      <TableCell className="py-0 pr-1.5 pl-2">
        <Link
          className="block truncate font-semibold outline-none after:absolute after:inset-0 focus-visible:after:rounded-[3px] focus-visible:after:border focus-visible:after:border-primary focus-visible:after:ring-[3px] focus-visible:after:ring-primary/20 focus-visible:after:ring-inset"
          to="/components/$componentId"
          params={{ componentId: component.id }}
          title={component.name}
        >
          {component.name}
        </Link>
        <span className="block truncate text-[12.5px] text-muted-foreground">
          {component.category}
          {component.part_number && <> · <span className={monoClassName}>{component.part_number}</span></>}
          {/* The places have their own column from the `sm` breakpoint up. */}
          {places.length > 0 && (
            <span className="sm:hidden">
              {' · '}<span className={monoClassName}>{places[0]}</span>
              {places.length > 1 && ` +${places.length - 1}`}
            </span>
          )}
        </span>
      </TableCell>
      <TableCell
        className={`hidden py-0 pr-3.5 pl-1.5 sm:table-cell ${monoClassName}`}
        title={places.length > 1 ? stockBreakdown(component.stock) : undefined}
      >
        {places.length === 0 ? <span className="text-muted-foreground">—</span> : (
          <span className="flex gap-1.5">
            <span className="truncate">{places.slice(0, placesShownInRow).join(' · ')}</span>
            {places.length > placesShownInRow && (
              <span className="flex-none text-muted-foreground">+{places.length - placesShownInRow}</span>
            )}
          </span>
        )}
      </TableCell>
      {showPicture && (
        <TableCell className="py-0 pr-2 pl-0">
          {drawing && <ComponentThumbnail drawing={drawing} />}
        </TableCell>
      )}
    </TableRow>
  )
}

/**
 * A part's drawing, scaled to fit whole in a square tile. The name beside it says what the part
 * is, so the picture carries no text of its own.
 */
function ComponentThumbnail({ drawing }: { drawing: ComponentDrawing }) {
  return (
    <span className="drawing-paper block size-10 rounded-sm border border-border bg-background p-[3px]">
      <img
        className="size-full object-contain"
        src={componentDrawingImageUrl(drawing)}
        alt=""
        loading="lazy"
        decoding="async"
        data-testid="component-thumbnail"
      />
    </span>
  )
}

interface ListPaginationProps {
  page: number
  /** How many components are on the page being shown. */
  shownCount: number
  totalKinds: number
  onPageChange: (page: number) => void
}

/** The range being shown and the Previous/Next controls. Nothing at all when one page holds everything. */
function ListPagination({ page, shownCount, totalKinds, onPageChange }: ListPaginationProps) {
  const lastPage = pageCount(totalKinds)
  if (lastPage === 1) return null
  const firstShown = (page - 1) * componentsPerPage + 1
  const lastShown = firstShown + shownCount - 1

  return (
    <nav aria-label="Pages of components" className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <p className="text-[13px] text-muted-foreground" data-testid="page-range">
        Showing <span className={`${monoClassName} text-foreground`}>{firstShown}–{lastShown}</span> of{' '}
        <span className={`${monoClassName} text-foreground`}>{totalKinds}</span>
      </p>
      <div className="flex items-center gap-2.5">
        <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
          Previous
        </Button>
        <span className="text-[13px] text-muted-foreground" aria-current="page">
          Page <span className={`${monoClassName} text-foreground`}>{page}</span> of{' '}
          <span className={`${monoClassName} text-foreground`}>{lastPage}</span>
        </span>
        <Button type="button" variant="outline" size="sm" disabled={page >= lastPage} onClick={() => onPageChange(page + 1)}>
          Next
        </Button>
      </div>
    </nav>
  )
}
