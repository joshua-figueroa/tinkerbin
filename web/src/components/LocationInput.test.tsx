import { useState } from 'react'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { listComponents } from '@/api/client'
import { makeComponent } from '@/test/fixtures'
import { renderWithProviders } from '@/test/renderWithProviders'
import { LocationInput } from './LocationInput'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  listComponents: vi.fn(),
}))

const submitted = vi.fn()

beforeEach(() => {
  submitted.mockReset()
  vi.mocked(listComponents).mockReset().mockResolvedValue([
    makeComponent({ id: '1', stock: [{ location: 'Yellow Bin', quantity: 12 }] }),
    makeComponent({ id: '2', stock: [{ location: 'Main Bin', quantity: 12 }] }),
    makeComponent({ id: '3', stock: [{ location: 'Main Bin', quantity: 8 }, { location: 'Shield Kit', quantity: 4 }] }),
    makeComponent({ id: '4', stock: [{ location: '', quantity: 12 }] }),
    makeComponent({ id: '5', stock: [{ location: 'Resurgence', quantity: 12 }] }),
  ])
})

function LocationForm({ initial }: { initial: string }) {
  const [location, setLocation] = useState(initial)
  return (
    <form onSubmit={(event) => { event.preventDefault(); submitted(location) }}>
      <label htmlFor="location">Location</label>
      <LocationInput id="location" value={location} onChange={setLocation} />
    </form>
  )
}

async function renderLocationInput(initial = '') {
  renderWithProviders(<LocationForm initial={initial} />)
  const input = await screen.findByRole('combobox', { name: 'Location' })
  await waitFor(() => expect(listComponents).toHaveBeenCalled())
  return input
}

function optionNames() {
  return screen.queryAllByRole('option').map((option) => option.textContent)
}

test('lists each existing location once, in order, and fills in the chosen one', async () => {
  const input = await renderLocationInput()
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

  await userEvent.click(input)
  await waitFor(() => expect(optionNames()).toEqual(['Main Bin', 'Resurgence', 'Shield Kit', 'Yellow Bin']))
  await userEvent.click(screen.getByRole('option', { name: 'Resurgence' }))

  expect(input).toHaveValue('Resurgence')
  expect(input).toHaveFocus()
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
})

test('offers every location when one is already filled in', async () => {
  const input = await renderLocationInput('Main Bin')
  await userEvent.click(input)
  await waitFor(() => expect(optionNames()).toEqual(['Main Bin', 'Resurgence', 'Shield Kit', 'Yellow Bin']))
  expect(screen.getByRole('option', { name: 'Main Bin' })).toHaveAttribute('aria-selected', 'true')
})

test('narrows the list while typing, ignoring case', async () => {
  const input = await renderLocationInput()
  await userEvent.type(input, 'bin')
  await waitFor(() => expect(optionNames()).toEqual(['Main Bin', 'Yellow Bin']))
})

test('accepts a new location', async () => {
  const input = await renderLocationInput()
  await userEvent.type(input, 'Shelf 3')
  expect(input).toHaveValue('Shelf 3')
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

  await userEvent.keyboard('{Enter}')
  expect(submitted).toHaveBeenCalledWith('Shelf 3')
})

test('works from the keyboard without submitting the form on a choice', async () => {
  const input = await renderLocationInput()
  await userEvent.click(input)
  await screen.findByRole('listbox')
  await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
  expect(input).toHaveValue('Resurgence')
  expect(submitted).not.toHaveBeenCalled()

  await userEvent.keyboard('{ArrowDown}')
  expect(screen.getByRole('listbox')).toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  expect(input).toHaveValue('Resurgence')
})

test('is still a text field when the locations cannot be loaded', async () => {
  vi.mocked(listComponents).mockRejectedValue(new Error('offline'))
  const input = await renderLocationInput()
  await userEvent.type(input, 'Shelf 3')
  expect(input).toHaveValue('Shelf 3')
})
