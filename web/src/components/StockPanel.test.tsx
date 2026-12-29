import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { adjustQuantity, ApiError, listComponents, moveStock } from '@/api/client'
import type { Component } from '@/api/types'
import { makeComponent } from '@/test/fixtures'
import { renderWithProviders } from '@/test/renderWithProviders'
import { StockPanel } from './StockPanel'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  adjustQuantity: vi.fn(),
  moveStock: vi.fn(),
  listComponents: vi.fn(),
}))

const uno = makeComponent({
  name: 'Arduino UNO R3',
  quantity: 3,
  stock: [{ location: 'Main Bin', quantity: 2 }, { location: 'Shield Kit', quantity: 1 }],
})

beforeEach(() => {
  vi.mocked(adjustQuantity).mockReset().mockResolvedValue(uno)
  vi.mocked(moveStock).mockReset().mockResolvedValue(uno)
  vi.mocked(listComponents).mockReset().mockResolvedValue([])
})

async function renderPanel(component: Component) {
  renderWithProviders(<StockPanel component={component} />)
  await screen.findByText('In stock')
}

function placeTexts() {
  return screen.getAllByTestId('stock-place').map((place) => place.querySelector('p')?.textContent)
}

test('shows the total and one place without repeating the count', async () => {
  await renderPanel(makeComponent({ quantity: 12 }))
  expect(screen.getByText('12')).toBeInTheDocument()
  expect(placeTexts()).toEqual(['B1'])
})

test('shows how many are in each place', async () => {
  await renderPanel(uno)
  expect(screen.getByText('3')).toBeInTheDocument()
  expect(placeTexts()).toEqual(['Main Bin2', 'Shield Kit1'])
})

test('names stock that has no place written down', async () => {
  await renderPanel(makeComponent({ quantity: 2, stock: [{ location: '', quantity: 2 }] }))
  expect(placeTexts()).toEqual(['No location'])
  await userEvent.click(screen.getByRole('button', { name: 'Increase quantity in No location' }))
  expect(adjustQuantity).toHaveBeenLastCalledWith(uno.id, '', 1)
})

test('adds and removes one in the place whose buttons were pressed', async () => {
  await renderPanel(uno)

  await userEvent.click(screen.getByRole('button', { name: 'Increase quantity in Shield Kit' }))
  expect(adjustQuantity).toHaveBeenLastCalledWith(uno.id, 'Shield Kit', 1)

  await userEvent.click(screen.getByRole('button', { name: 'Decrease quantity in Main Bin' }))
  expect(adjustQuantity).toHaveBeenLastCalledWith(uno.id, 'Main Bin', -1)
})

test('disables decrease in a place that holds nothing', async () => {
  await renderPanel(makeComponent({ quantity: 0 }))
  expect(screen.getByRole('button', { name: 'Decrease quantity in B1' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Increase quantity in B1' })).toBeEnabled()
})

test('shows not enough in stock on a 409', async () => {
  vi.mocked(adjustQuantity).mockRejectedValue(new ApiError(409, 'insufficient_quantity', 'x'))
  await renderPanel(makeComponent({ quantity: 3 }))

  await userEvent.click(screen.getByRole('button', { name: 'Decrease quantity in B1' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('Not enough in stock')
  expect(screen.getByRole('button', { name: 'Decrease quantity in B1' })).toBeEnabled()
})

test('starts a new place with a count', async () => {
  await renderPanel(uno)
  await userEvent.click(screen.getByRole('button', { name: 'Add a place' }))
  await userEvent.type(screen.getByRole('combobox', { name: 'Location' }), ' Desk ')
  const quantity = screen.getByRole('spinbutton', { name: 'How many' })
  await userEvent.clear(quantity)
  await userEvent.type(quantity, '5')
  await userEvent.click(screen.getByRole('button', { name: 'Add' }))

  expect(adjustQuantity).toHaveBeenCalledWith(uno.id, 'Desk', 5)
  expect(await screen.findByRole('button', { name: 'Add a place' })).toBeInTheDocument()
})

test('moves all of a place by default, or only some', async () => {
  await renderPanel(uno)
  await userEvent.click(screen.getByRole('button', { name: 'Move stock out of Main Bin' }))
  const form = screen.getAllByTestId('stock-place')[0]
  const moveButton = within(form).getByRole('button', { name: 'Move' })
  expect(within(form).getByRole('spinbutton', { name: 'How many' })).toHaveValue(2)

  await userEvent.type(within(form).getByRole('combobox', { name: 'Move to' }), 'Main Bin')
  expect(moveButton).toBeDisabled()

  await userEvent.clear(within(form).getByRole('combobox', { name: 'Move to' }))
  await userEvent.type(within(form).getByRole('combobox', { name: 'Move to' }), 'Desk')
  await userEvent.clear(within(form).getByRole('spinbutton', { name: 'How many' }))
  await userEvent.type(within(form).getByRole('spinbutton', { name: 'How many' }), '3')
  expect(moveButton).toBeDisabled()

  await userEvent.clear(within(form).getByRole('spinbutton', { name: 'How many' }))
  await userEvent.type(within(form).getByRole('spinbutton', { name: 'How many' }), '1')
  await userEvent.click(moveButton)

  expect(moveStock).toHaveBeenCalledWith(uno.id, { from: 'Main Bin', to: 'Desk', quantity: 1 })
})

test('renames a place that holds nothing', async () => {
  await renderPanel(makeComponent({ quantity: 0 }))
  await userEvent.click(screen.getByRole('button', { name: 'Move stock out of B1' }))
  expect(screen.queryByRole('spinbutton', { name: 'How many' })).not.toBeInTheDocument()
  await userEvent.type(screen.getByRole('combobox', { name: 'Move to' }), 'C4')
  await userEvent.click(screen.getByRole('button', { name: 'Move' }))

  expect(moveStock).toHaveBeenCalledWith(uno.id, { from: 'B1', to: 'C4', quantity: 0 })
})
