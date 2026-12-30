import { X } from 'lucide-react'
import type { StockLine } from '@/api/types'
import { LocationInput } from '@/components/LocationInput'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { appear } from '@/lib/motion'

interface StartingStockFieldsProps {
  stock: StockLine[]
  /** The server's messages, named by line, such as `stock.1.location`. */
  errors: Record<string, string>
  onChange: (stock: StockLine[]) => void
}

const labelClassName = 'mb-[5px] block text-[13px] leading-[1.45] font-semibold'

/** The places a new component starts in, and how many are in each. */
export function StartingStockFields({ stock, errors, onChange }: StartingStockFieldsProps) {
  const severalPlaces = stock.length > 1

  function changeLine(index: number, change: Partial<StockLine>) {
    onChange(stock.map((line, candidate) => candidate === index ? { ...line, ...change } : line))
  }

  return (
    <section className="rounded-lg border border-border bg-card px-4 py-3.5 max-md:order-last md:mb-2" aria-labelledby="starting-stock">
      <h2 className="text-[13px] leading-none font-semibold text-muted-foreground" id="starting-stock">In stock</h2>
      <ul className="mt-3.5 space-y-2">
        {stock.map((line, index) => {
          const quantityError = errors[`stock.${index}.quantity`]
          const locationError = errors[`stock.${index}.location`]
          const place = index === 0 ? '' : ` ${index + 1}`
          return (
            // Only the first line shows its labels. The rest read as rows below them.
            <li key={index} className={`grid gap-x-3 ${severalPlaces ? 'grid-cols-[6rem_minmax(0,1fr)_36px]' : 'grid-cols-[6rem_minmax(0,1fr)]'} ${index > 0 ? appear : ''}`}>
              <div>
                <Label className={index === 0 ? labelClassName : 'sr-only'} htmlFor={`stock-quantity-${index}`}>Quantity{place}</Label>
                <Input
                  id={`stock-quantity-${index}`}
                  className="font-mono text-[13px]"
                  type="number"
                  min={0}
                  max={100000}
                  step={1}
                  value={line.quantity}
                  aria-invalid={Boolean(quantityError)}
                  onChange={(event) => changeLine(index, { quantity: Number(event.currentTarget.value) })}
                />
              </div>
              <div>
                <Label className={index === 0 ? labelClassName : 'sr-only'} htmlFor={`stock-location-${index}`}>Location{place}</Label>
                <LocationInput id={`stock-location-${index}`} value={line.location} invalid={Boolean(locationError)} onChange={(location) => changeLine(index, { location })} />
              </div>
              {severalPlaces && (
                <Button
                  className="size-9 self-end text-muted-foreground"
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={`Remove place ${index + 1}`}
                  onClick={() => onChange(stock.filter((_, candidate) => candidate !== index))}
                >
                  <X aria-hidden="true" />
                </Button>
              )}
              {quantityError && <p className="col-span-full mt-1 text-[13px] text-destructive" role="alert">Quantity {quantityError}</p>}
              {locationError && <p className="col-span-full mt-1 text-[13px] text-destructive" role="alert">Location {locationError}</p>}
            </li>
          )
        })}
      </ul>
      {errors.stock && <p className="mt-2 text-[13px] text-destructive" role="alert">Quantities {errors.stock}</p>}
      <Button className="mt-1.5 px-0" type="button" variant="link" size="sm" onClick={() => onChange([...stock, { location: '', quantity: 1 }])}>
        Add a place
      </Button>
    </section>
  )
}
