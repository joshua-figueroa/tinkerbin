import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { listCategories, listComponents } from '@/api/client'
import { makeComponent } from '@/test/fixtures'
import { renderWithProviders } from '@/test/renderWithProviders'
import { ComponentListPage } from './ComponentListPage'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  listComponents: vi.fn(),
  listCategories: vi.fn(),
}))

const nano = makeComponent({ id: 'a', name: 'Arduino Nano', category: 'microcontroller', quantity: 4 })
const holder = makeComponent({ id: 'b', name: '18650 battery holder', category: 'power', quantity: 0 })

beforeEach(() => {
  vi.mocked(listComponents).mockReset()
  vi.mocked(listCategories).mockReset().mockResolvedValue(['microcontroller', 'power'])
})

function renderList(props: Partial<Parameters<typeof ComponentListPage>[0]> = {}) {
  const onSearchChange = vi.fn()
  const onCategoryChange = vi.fn()
  renderWithProviders(
    <ComponentListPage q="" onSearchChange={onSearchChange} onCategoryChange={onCategoryChange} {...props} />,
  )
  return { onSearchChange, onCategoryChange }
}

test('lists components with a summary', async () => {
  vi.mocked(listComponents).mockResolvedValue([nano, holder])
  renderList()
  expect(await screen.findByRole('link', { name: 'Arduino Nano' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '18650 battery holder' })).toBeInTheDocument()
  expect(screen.getByTestId('inventory-summary')).toHaveTextContent('2 kinds of part, 4 pieces in the bin')
})

test('marks zero stock', async () => {
  vi.mocked(listComponents).mockResolvedValue([nano, holder])
  renderList()
  const emptyRow = (await screen.findByRole('link', { name: '18650 battery holder' })).closest('tr')
  if (!emptyRow) throw new Error('the component link is not inside a table row')
  expect(within(emptyRow).getByText(/out of stock/)).toBeInTheDocument()
  const stockedRow = screen.getByRole('link', { name: 'Arduino Nano' }).closest('tr')
  if (!stockedRow) throw new Error('the component link is not inside a table row')
  expect(within(stockedRow).queryByText(/out of stock/)).not.toBeInTheDocument()
})

test('shows the empty-bin state', async () => {
  vi.mocked(listComponents).mockResolvedValue([])
  renderList()
  expect(await screen.findByRole('heading', { name: 'Your bin is empty' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Add component' })).toBeInTheDocument()
})

test('shows the no-matches state when a filter is active', async () => {
  vi.mocked(listComponents).mockResolvedValue([])
  const { onSearchChange, onCategoryChange } = renderList({ q: 'zzz' })
  expect(await screen.findByRole('heading', { name: 'No components match' })).toBeInTheDocument()
  expect(screen.queryByText('Your bin is empty')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Clear filter' }))
  expect(onSearchChange).toHaveBeenCalledWith('')
  expect(onCategoryChange).toHaveBeenCalledWith(undefined)
})

test('shows the request error', async () => {
  vi.mocked(listComponents).mockRejectedValue(new Error('The bench is on fire'))
  renderList()
  expect(await screen.findByRole('alert')).toHaveTextContent('The bench is on fire')
  expect(screen.queryByTestId('inventory-summary')).not.toBeInTheDocument()
})
