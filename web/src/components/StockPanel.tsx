import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { adjustQuantity, ApiError } from '@/api/client'
import type { Component } from '@/api/types'
import { LoadingStatus } from '@/components/LoadingStatus'
import { Button } from '@/components/ui/button'

interface StockPanelProps {
  component: Component
}

/** The stock count for one component, with one-tap buttons to count a part in or out. */
export function StockPanel({ component }: StockPanelProps) {
  const queryClient = useQueryClient()
  const [message, setMessage] = useState('')
  const mutation = useMutation({
    mutationFn: (delta: number) => adjustQuantity(component.id, delta),
    onSuccess: async (updated) => {
      queryClient.setQueryData(['component', component.id], updated)
      await queryClient.invalidateQueries({ queryKey: ['components'] })
    },
  })

  async function changeQuantity(delta: number) {
    setMessage('')
    try {
      await mutation.mutateAsync(delta)
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setMessage('Not enough in stock')
      } else {
        setMessage(error instanceof Error ? error.message : 'Unable to adjust quantity')
      }
    }
  }

  return (
    <aside className="rounded-lg border border-border bg-card p-3.5" aria-labelledby="stock-panel-title">
      <h2 className="text-[13px] leading-none font-semibold text-muted-foreground" id="stock-panel-title">In stock</h2>
      <p className="mt-3 mb-0.5 font-mono text-[58px] leading-none font-medium tracking-[-0.04em]" aria-live="polite">
        {component.quantity}
      </p>
      {component.location && (
        <p className="wrap-break-word text-muted-foreground" data-testid="stock-location">
          Drawer <span className="font-mono text-[12.5px] tracking-[-0.01em] text-foreground">{component.location}</span>
        </p>
      )}
      <div className="mt-3.5 grid grid-cols-2 gap-1.5">
        <Button
          className="h-10 text-[17px]"
          type="button"
          variant="outline"
          disabled={mutation.isPending || component.quantity === 0}
          onClick={() => void changeQuantity(-1)}
          aria-label="Decrease quantity"
        >
          −
        </Button>
        <Button
          className="h-10 text-[17px]"
          type="button"
          variant="outline"
          disabled={mutation.isPending}
          onClick={() => void changeQuantity(1)}
          aria-label="Increase quantity"
        >
          +
        </Button>
      </div>
      {mutation.isPending && <LoadingStatus label="Updating stock…" className="mt-2.5 text-[13px]" />}
      {message && <p className="mt-2.5 text-[13px] text-destructive" role="alert">{message}</p>}
    </aside>
  )
}
