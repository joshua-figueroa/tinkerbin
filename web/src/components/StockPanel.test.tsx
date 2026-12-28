import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { adjustQuantity, ApiError } from '@/api/client'
import type { Component } from '@/api/types'
import { makeComponent } from '@/test/fixtures'
import { StockPanel } from './StockPanel'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  adjustQuantity: vi.fn(),
}))

beforeEach(() => {
  vi.mocked(adjustQuantity).mockReset()
})

function renderPanel(component: Component) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <StockPanel component={component} />
    </QueryClientProvider>,
  )
}

test('shows quantity and drawer', () => {
  const { unmount } = renderPanel(makeComponent({ quantity: 12, location: 'B1' }))
  expect(screen.getByText('In stock')).toBeInTheDocument()
  expect(screen.getByText('12')).toBeInTheDocument()
  expect(screen.getByTestId('stock-location')).toHaveTextContent('Drawer B1')
  unmount()

  renderPanel(makeComponent({ quantity: 12, location: '' }))
  expect(screen.queryByText(/Drawer/)).not.toBeInTheDocument()
})

test('adds and removes one', async () => {
  const component = makeComponent({ quantity: 12 })
  vi.mocked(adjustQuantity).mockResolvedValue(component)
  renderPanel(component)

  await userEvent.click(screen.getByRole('button', { name: 'Increase quantity' }))
  expect(adjustQuantity).toHaveBeenLastCalledWith(component.id, 1)

  await userEvent.click(screen.getByRole('button', { name: 'Decrease quantity' }))
  expect(adjustQuantity).toHaveBeenLastCalledWith(component.id, -1)
})

test('disables decrease at zero', () => {
  renderPanel(makeComponent({ quantity: 0 }))
  expect(screen.getByRole('button', { name: 'Decrease quantity' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Increase quantity' })).toBeEnabled()
})

test('shows not enough in stock on a 409', async () => {
  vi.mocked(adjustQuantity).mockRejectedValue(new ApiError(409, 'insufficient_quantity', 'x'))
  renderPanel(makeComponent({ quantity: 3 }))

  await userEvent.click(screen.getByRole('button', { name: 'Decrease quantity' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('Not enough in stock')
  expect(screen.getByRole('button', { name: 'Decrease quantity' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Increase quantity' })).toBeEnabled()
})
