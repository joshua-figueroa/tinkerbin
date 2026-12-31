import { Link } from '@tanstack/react-router'
import { componentDrawingImageUrl } from '@/api/client'
import type { Component, ComponentDrawing } from '@/api/types'
import { CategoryBand } from '@/components/CategoryBand'
import { StockCount } from '@/components/StockCount'
import { useComponentDrawings, useComponentDrawingsLoaded } from '@/hooks/useComponentDrawings'
import { fadeIn } from '@/lib/motion'
import { stockBreakdown } from '@/lib/stockPlaces'

interface ComponentTilesProps {
  components: Component[]
  /** The drawer the tiles are in. Each then counts the pieces kept there, not all the part has. */
  place?: string
}

/** The parts as pictures, for finding one by the look of it. The list is the denser view. */
export function ComponentTiles({ components, place }: ComponentTilesProps) {
  const drawings = useComponentDrawings()
  const drawingsLoaded = useComponentDrawingsLoaded()
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5">
      {components.map((component) => (
        <ComponentTile
          component={component}
          drawing={drawings.get(component.id)}
          drawingsLoaded={drawingsLoaded}
          place={place}
          key={component.id}
        />
      ))}
    </ul>
  )
}

interface ComponentTileProps {
  component: Component
  drawing: ComponentDrawing | undefined
  drawingsLoaded: boolean
  place: string | undefined
}

function ComponentTile({ component, drawing, drawingsLoaded, place }: ComponentTileProps) {
  const places = component.stock.map((line) => line.location).filter(Boolean)
  const quantityHere = place === undefined
    ? component.quantity
    : component.stock.find((line) => line.location === place)?.quantity ?? 0
  const quantityElsewhere = component.quantity - quantityHere
  return (
    // `relative` makes the tile the box that the name link's overlay stretches across.
    <li className={`group relative flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card transition-colors hover:border-primary ${fadeIn}`}>
      {drawing ? (
        // The picture is taken out of the flow, or a tall drawing would stretch the box past its ratio.
        <span className="drawing-paper relative block aspect-[4/3] border-b border-border bg-background">
          <img
            className="absolute inset-0 size-full object-contain p-3 transition-transform duration-200 group-hover:scale-105"
            src={componentDrawingImageUrl(drawing)}
            alt=""
            loading="lazy"
            decoding="async"
            data-testid="component-picture"
          />
        </span>
      ) : (
        <span className="flex aspect-[4/3] items-center justify-center border-b border-border bg-header text-[12.5px] text-muted-foreground">
          {drawingsLoaded && 'No drawing'}
        </span>
      )}
      <div className="flex flex-1">
        <CategoryBand category={component.category} />
        <div className="min-w-0 flex-1 px-2.5 py-2">
          <Link
            className="block truncate text-sm font-semibold outline-none after:absolute after:inset-0 focus-visible:after:rounded-[3px] focus-visible:after:border focus-visible:after:border-primary focus-visible:after:ring-[3px] focus-visible:after:ring-primary/20 focus-visible:after:ring-inset"
            to="/components/$componentId"
            params={{ componentId: component.id }}
            title={component.name}
          >
            {component.name}
          </Link>
          <span className="block truncate text-[12.5px] text-muted-foreground">{component.category}</span>
          <span
            className="mt-1 flex items-baseline gap-2 font-mono text-[12.5px] tracking-[-0.01em]"
            title={component.stock.length > 1 ? stockBreakdown(component.stock) : undefined}
          >
            <span className="flex-none font-medium"><StockCount quantity={quantityHere} /></span>
            {place !== undefined && quantityElsewhere > 0 && (
              <span className="truncate text-muted-foreground">+{quantityElsewhere} elsewhere</span>
            )}
            {place === undefined && places.length > 0 && (
              <span className="truncate text-muted-foreground">
                {places[0]}{places.length > 1 && ` +${places.length - 1}`}
              </span>
            )}
          </span>
        </div>
      </div>
    </li>
  )
}
