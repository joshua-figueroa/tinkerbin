import { ToggleGroup as ToggleGroupPrimitive } from 'radix-ui'
import type { PlaceCount } from '@/api/types'
import { placeName } from '@/lib/stockPlaces'

interface PlaceDrawersProps {
  /** Every place parts are kept in, with how many kinds of part the search finds in each. */
  drawers: PlaceCount[]
  /** The open drawer. An empty string is the one for parts with no location. */
  openPlace: string | undefined
  onChange: (place: string | undefined) => void
  /** Whether a search or category is narrowing the counts. */
  filtered: boolean
}

// Radix reads an empty value as "nothing selected", and the drawer for no location is an empty string.
const valuePrefix = 'place:'

const drawerClass = [
  'relative h-14 min-w-0 cursor-pointer rounded-md border border-border bg-header px-2.5 text-left text-muted-foreground outline-none sm:px-4',
  'transition-[height,padding,background-color,color,opacity] duration-200 ease-out',
  'hover:bg-card hover:text-foreground',
  'focus-visible:z-20 focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/20',
  // The open drawer is pulled out of its row far enough to show its handle, as on a project's tabs.
  'data-[state=on]:z-10 data-[state=on]:h-[4.5rem] data-[state=on]:bg-card data-[state=on]:pb-4 data-[state=on]:text-foreground',
  'before:origin-top before:scale-y-0 before:transition-transform before:duration-200 before:ease-out data-[state=on]:before:scale-y-100',
  'before:absolute before:inset-y-0 before:left-0 before:w-1.5 before:rounded-l-[3px] before:bg-primary',
  'after:absolute after:bottom-2 after:left-1/2 after:h-1 after:w-10 after:-translate-x-1/2 after:rounded-full after:bg-border after:opacity-0 after:transition-opacity after:duration-100 data-[state=on]:after:opacity-100 data-[state=on]:after:delay-100',
].join(' ')

function contentsOf(kinds: number, filtered: boolean): string {
  if (kinds === 0) return filtered ? 'No matches' : 'Empty'
  return `${kinds} ${kinds === 1 ? 'kind' : 'kinds'}`
}

/**
 * The places parts are kept in, drawn as a cabinet of drawers. One is open at a time, and pressing
 * the open drawer shuts it.
 */
export function PlaceDrawers({ drawers, openPlace, onChange, filtered }: PlaceDrawersProps) {
  // Parts with no location are the leftovers, so their drawer goes last however full it is.
  const ordered = [...drawers.filter((drawer) => drawer.location !== ''), ...drawers.filter((drawer) => drawer.location === '')]

  return (
    <ToggleGroupPrimitive.Root
      type="single"
      aria-label="Drawers"
      // Each row is as tall as an open drawer, so opening one moves nothing else.
      className="grid auto-rows-[4.5rem] grid-cols-2 items-start gap-x-2 gap-y-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6"
      value={openPlace === undefined ? '' : valuePrefix + openPlace}
      onValueChange={(value) => onChange(value === '' ? undefined : value.slice(valuePrefix.length))}
    >
      {ordered.map((drawer) => {
        const name = placeName(drawer.location)
        const contents = contentsOf(drawer.kinds, filtered)
        // A drawer with nothing the search wants is dimmed, unless it is the open one.
        const dimmed = drawer.kinds === 0 && drawer.location !== openPlace
        return (
          <ToggleGroupPrimitive.Item
            key={drawer.location}
            value={valuePrefix + drawer.location}
            className={dimmed ? `${drawerClass} opacity-55` : drawerClass}
            aria-label={`${name}, ${contents.toLowerCase()}`}
            title={name}
          >
            <span className="block truncate text-[14px] leading-5 font-semibold">{name}</span>
            <span className="block truncate font-mono text-[11.5px] leading-4 tracking-[-0.01em] text-muted-foreground">
              {contents}
            </span>
          </ToggleGroupPrimitive.Item>
        )
      })}
    </ToggleGroupPrimitive.Root>
  )
}
