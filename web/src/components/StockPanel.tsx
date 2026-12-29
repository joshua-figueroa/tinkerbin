import { useState } from 'react'
import type { FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { adjustQuantity, ApiError, moveStock } from '@/api/client'
import type { Component, StockLine } from '@/api/types'
import { LoadingStatus } from '@/components/LoadingStatus'
import { LocationInput } from '@/components/LocationInput'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { placeName } from '@/lib/stockPlaces'

interface StockPanelProps {
  component: Component
}

type OpenForm = { kind: 'add' } | { kind: 'move'; from: string } | undefined

const monoClassName = 'font-mono text-[12.5px] tracking-[-0.01em]'

export function StockPanel({ component }: StockPanelProps) {
  const queryClient = useQueryClient()
  const [message, setMessage] = useState('')
  const [openForm, setOpenForm] = useState<OpenForm>()
  const mutation = useMutation({
    mutationFn: (change: () => Promise<Component>) => change(),
    onSuccess: async (updated) => {
      queryClient.setQueryData(['component', component.id], updated)
      await queryClient.invalidateQueries({ queryKey: ['components'] })
    },
  })
  const severalPlaces = component.stock.length > 1

  async function changeStock(change: () => Promise<Component>) {
    setMessage('')
    try {
      await mutation.mutateAsync(change)
      setOpenForm(undefined)
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setMessage('Not enough in stock')
      } else {
        setMessage(error instanceof Error ? error.message : 'Unable to change the stock')
      }
    }
  }

  return (
    <aside className="rounded-lg border border-border bg-card px-4 py-3.5" aria-labelledby="stock-panel-title">
      <div className="grid gap-x-6 gap-y-3 sm:grid-cols-[auto_minmax(0,1fr)]">
        <div>
          <h2 className="text-[13px] leading-none font-semibold text-muted-foreground" id="stock-panel-title">In stock</h2>
          <p className="mt-3 font-mono text-[58px] leading-none font-medium tracking-[-0.04em]" aria-live="polite">
            {component.quantity}
          </p>
        </div>
        <div className="sm:border-l sm:border-row sm:pl-6">
          <ul className="space-y-2.5">
            {component.stock.map((line) => {
              const name = placeName(line.location)
              const moving = openForm?.kind === 'move' && openForm.from === line.location
              return (
                <li key={line.location} data-testid="stock-place">
                  <div className="flex items-center gap-3">
                    <p className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
                      <span className={line.location ? `min-w-0 wrap-anywhere ${monoClassName}` : 'text-[13px] text-muted-foreground'}>{name}</span>
                      {severalPlaces && <span className={`${monoClassName} font-medium`}>{line.quantity}</span>}
                    </p>
                    {!moving && (
                      <div className="flex flex-none gap-1.5">
                        <Button
                          className="h-10 w-11 text-[17px]"
                          type="button"
                          variant="outline"
                          disabled={mutation.isPending || line.quantity === 0}
                          onClick={() => void changeStock(() => adjustQuantity(component.id, line.location, -1))}
                          aria-label={`Decrease quantity in ${name}`}
                        >
                          −
                        </Button>
                        <Button
                          className="h-10 w-11 text-[17px]"
                          type="button"
                          variant="outline"
                          disabled={mutation.isPending}
                          onClick={() => void changeStock(() => adjustQuantity(component.id, line.location, 1))}
                          aria-label={`Increase quantity in ${name}`}
                        >
                          +
                        </Button>
                        <Button
                          className="h-10 px-2.5"
                          type="button"
                          variant="outline"
                          disabled={mutation.isPending}
                          onClick={() => { setMessage(''); setOpenForm({ kind: 'move', from: line.location }) }}
                          aria-label={`Move stock out of ${name}`}
                        >
                          Move
                        </Button>
                      </div>
                    )}
                  </div>
                  {moving && (
                    <MoveForm
                      line={line}
                      pending={mutation.isPending}
                      onCancel={() => setOpenForm(undefined)}
                      onSubmit={(to, quantity) => void changeStock(() => moveStock(component.id, { from: line.location, to, quantity }))}
                    />
                  )}
                </li>
              )
            })}
          </ul>
          <div className="mt-2.5">
            {openForm?.kind === 'add' ? (
              <AddPlaceForm
                pending={mutation.isPending}
                onCancel={() => setOpenForm(undefined)}
                onSubmit={(location, quantity) => void changeStock(() => adjustQuantity(component.id, location, quantity))}
              />
            ) : (
              <Button
                className="px-0"
                type="button"
                variant="link"
                size="sm"
                disabled={mutation.isPending}
                onClick={() => { setMessage(''); setOpenForm({ kind: 'add' }) }}
              >
                Add a place
              </Button>
            )}
          </div>
          {mutation.isPending && <LoadingStatus label="Updating stock…" className="mt-1.5 text-[13px]" />}
          {message && <p className="mt-1.5 text-[13px] text-destructive" role="alert">{message}</p>}
        </div>
      </div>
    </aside>
  )
}

const fieldLabelClassName = 'mb-[5px] block text-[13px] leading-[1.45] font-semibold'

function wholeNumberBetween(text: string, minimum: number, maximum: number): number | undefined {
  const value = Number(text)
  return text.trim() !== '' && Number.isInteger(value) && value >= minimum && value <= maximum ? value : undefined
}

interface MoveFormProps {
  line: StockLine
  pending: boolean
  onCancel: () => void
  onSubmit: (to: string, quantity: number) => void
}

/** A place holding nothing is only given a new name. */
function MoveForm({ line, pending, onCancel, onSubmit }: MoveFormProps) {
  const [to, setTo] = useState('')
  const [quantityText, setQuantityText] = useState(String(line.quantity))
  const empty = line.quantity === 0
  const quantity = empty ? 0 : wholeNumberBetween(quantityText, 1, line.quantity)
  const samePlace = to.trim() === line.location

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (quantity !== undefined && !samePlace) onSubmit(to.trim(), quantity)
  }

  return (
    <form className="mt-1.5 max-w-xs space-y-2" onSubmit={submit}>
      <div>
        <Label className={fieldLabelClassName} htmlFor="stock-move-to">Move to</Label>
        <LocationInput id="stock-move-to" value={to} onChange={setTo} />
      </div>
      {!empty && (
        <div>
          <Label className={fieldLabelClassName} htmlFor="stock-move-quantity">How many</Label>
          <Input
            id="stock-move-quantity"
            className="font-mono text-[13px]"
            type="number"
            min={1}
            max={line.quantity}
            step={1}
            aria-invalid={quantity === undefined}
            value={quantityText}
            onChange={(event) => setQuantityText(event.currentTarget.value)}
          />
        </div>
      )}
      <div className="flex gap-1.5">
        <Button type="submit" size="sm" disabled={pending || quantity === undefined || samePlace}>Move</Button>
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}

interface AddPlaceFormProps {
  pending: boolean
  onCancel: () => void
  onSubmit: (location: string, quantity: number) => void
}

function AddPlaceForm({ pending, onCancel, onSubmit }: AddPlaceFormProps) {
  const [location, setLocation] = useState('')
  const [quantityText, setQuantityText] = useState('1')
  const quantity = wholeNumberBetween(quantityText, 1, 100000)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (quantity !== undefined) onSubmit(location.trim(), quantity)
  }

  return (
    <form className="max-w-xs space-y-2" onSubmit={submit}>
      <div>
        <Label className={fieldLabelClassName} htmlFor="stock-add-location">Location</Label>
        <LocationInput id="stock-add-location" value={location} onChange={setLocation} />
      </div>
      <div>
        <Label className={fieldLabelClassName} htmlFor="stock-add-quantity">How many</Label>
        <Input
          id="stock-add-quantity"
          className="font-mono text-[13px]"
          type="number"
          min={1}
          max={100000}
          step={1}
          aria-invalid={quantity === undefined}
          value={quantityText}
          onChange={(event) => setQuantityText(event.currentTarget.value)}
        />
      </div>
      <div className="flex gap-1.5">
        <Button type="submit" size="sm" disabled={pending || quantity === undefined}>Add</Button>
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}
