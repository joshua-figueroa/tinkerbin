import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { adjustQuantity, ApiError } from '../api/client'
import type { Component } from '../api/types'

interface QuantityStepperProps {
  component: Component
}

export function QuantityStepper({ component }: QuantityStepperProps) {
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
    <div className="flex items-center gap-2">
      <button className="rounded border border-slate-300 px-3 py-1 text-sm disabled:opacity-50" type="button" disabled={mutation.isPending} onClick={() => void changeQuantity(-1)} aria-label="Decrease quantity">−1</button>
      <span className="min-w-8 text-center text-sm font-medium" aria-live="polite">{component.quantity}</span>
      <button className="rounded border border-slate-300 px-3 py-1 text-sm disabled:opacity-50" type="button" disabled={mutation.isPending} onClick={() => void changeQuantity(1)} aria-label="Increase quantity">+1</button>
      {message && <span className="text-sm text-red-700" role="alert">{message}</span>}
    </div>
  )
}
