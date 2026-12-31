import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { listCategories, listComponentDrawings, listComponentPage } from '@/api/client'
import type { Component, ComponentDrawing, ComponentPage } from '@/api/types'
import { componentListViewStorageKey } from '@/lib/componentListView'
import { makeComponent } from '@/test/fixtures'
import { renderWithProviders } from '@/test/renderWithProviders'
import { ComponentListPage } from './ComponentListPage'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  listComponentPage: vi.fn(),
  listCategories: vi.fn(),
  listComponentDrawings: vi.fn(),
}))

const nano = makeComponent({ id: 'a', name: 'Arduino Nano', category: 'microcontroller', quantity: 4 })
const holder = makeComponent({ id: 'b', name: '18650 battery holder', category: 'power', quantity: 0 })

const nanoDrawing: ComponentDrawing = {
  component_id: nano.id,
  title: 'Arduino Nano',
  source: 'library',
  width: 170,
  height: 70,
  pins: [],
  created_at: '2026-12-30T00:00:00Z',
}

beforeEach(() => {
  window.localStorage.clear()
  vi.mocked(listComponentPage).mockReset()
  vi.mocked(listCategories).mockReset().mockResolvedValue(['microcontroller', 'power'])
  vi.mocked(listComponentDrawings).mockReset().mockResolvedValue([])
})

/** A server reply holding `components`, with totals that default to just those components. */
function pageOf(components: Component[], totals: Partial<ComponentPage> = {}): ComponentPage {
  const kindsByCategory: ComponentPage['kinds_by_category'] = {}
  let pieces = 0
  for (const component of components) {
    kindsByCategory[component.category] = (kindsByCategory[component.category] ?? 0) + 1
    pieces += component.quantity
  }
  return { components, total_kinds: components.length, total_pieces: pieces, kinds_by_category: kindsByCategory, kinds_by_place: [], ...totals }
}

function renderList(props: Partial<Parameters<typeof ComponentListPage>[0]> = {}) {
  const onSearchChange = vi.fn()
  const onCategoryChange = vi.fn()
  const onPlaceChange = vi.fn()
  const onPageChange = vi.fn()
  renderWithProviders(
    <ComponentListPage
      q=""
      page={1}
      onSearchChange={onSearchChange}
      onCategoryChange={onCategoryChange}
      onPlaceChange={onPlaceChange}
      onPageChange={onPageChange}
      {...props}
    />,
  )
  return { onSearchChange, onCategoryChange, onPlaceChange, onPageChange }
}

test('lists components with a summary', async () => {
  vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano, holder]))
  renderList()
  expect(await screen.findByRole('link', { name: 'Arduino Nano' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '18650 battery holder' })).toBeInTheDocument()
  expect(screen.getByTestId('inventory-summary')).toHaveTextContent('2 kinds of part, 4 pieces in the bin')
})

test('marks zero stock', async () => {
  vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano, holder]))
  renderList()
  const emptyRow = (await screen.findByRole('link', { name: '18650 battery holder' })).closest('tr')
  if (!emptyRow) throw new Error('the component link is not inside a table row')
  expect(within(emptyRow).getByText(/out of stock/)).toBeInTheDocument()
  const stockedRow = screen.getByRole('link', { name: 'Arduino Nano' }).closest('tr')
  if (!stockedRow) throw new Error('the component link is not inside a table row')
  expect(within(stockedRow).queryByText(/out of stock/)).not.toBeInTheDocument()
})

test('lists the places a component is in, naming two and counting the rest', async () => {
  const wires = makeComponent({
    id: 'c',
    name: 'Jumper wire',
    quantity: 12,
    stock: [
      { location: 'Main Bin', quantity: 6 },
      { location: 'Shield Kit', quantity: 3 },
      { location: '', quantity: 2 },
      { location: 'Desk', quantity: 1 },
    ],
  })
  const loose = makeComponent({ id: 'd', name: 'Loose LED', quantity: 2, stock: [{ location: '', quantity: 2 }] })
  vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano, wires, loose]))
  renderList()

  const placesOf = (name: string) => {
    const cell = screen.getByRole('link', { name }).closest('tr')?.querySelectorAll('td')[3]
    if (!cell) throw new Error(`no places cell for ${name}`)
    return cell
  }
  await screen.findByRole('link', { name: 'Jumper wire' })
  expect(placesOf('Arduino Nano')).toHaveTextContent(/^B1$/)
  expect(placesOf('Arduino Nano')).not.toHaveAttribute('title')
  expect(placesOf('Jumper wire')).toHaveTextContent(/^Main Bin · Shield Kit\+1$/)
  expect(placesOf('Jumper wire')).toHaveAttribute('title', 'Main Bin 6, Shield Kit 3, No location 2, Desk 1')
  expect(placesOf('Loose LED')).toHaveTextContent(/^—$/)
})

test('shows the drawing of a component that has one', async () => {
  vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano, holder]))
  vi.mocked(listComponentDrawings).mockResolvedValue([nanoDrawing])
  renderList()
  const picture = await screen.findByTestId('component-thumbnail')
  expect(picture.closest('tr')).toBe(screen.getByRole('link', { name: 'Arduino Nano' }).closest('tr'))
  expect(picture).toHaveAttribute('src', '/api/components/a/drawing/image?v=2026-12-30T00%3A00%3A00Z')
  const holderRow = screen.getByRole('link', { name: '18650 battery holder' }).closest('tr')
  if (!holderRow) throw new Error('the component link is not inside a table row')
  expect(within(holderRow).queryByTestId('component-thumbnail')).not.toBeInTheDocument()
  expect(screen.getAllByRole('columnheader')).toHaveLength(5)
})

test('has no picture column when no component has a drawing', async () => {
  vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano, holder]))
  renderList()
  await screen.findByRole('link', { name: 'Arduino Nano' })
  expect(screen.getAllByRole('columnheader')).toHaveLength(4)
})

test('shows the empty-bin state', async () => {
  vi.mocked(listComponentPage).mockResolvedValue(pageOf([]))
  renderList()
  expect(await screen.findByRole('heading', { name: 'Your bin is empty' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Add component' })).toBeInTheDocument()
})

test('shows the no-matches state when a filter is active', async () => {
  vi.mocked(listComponentPage).mockResolvedValue(pageOf([]))
  const { onSearchChange, onCategoryChange } = renderList({ q: 'zzz' })
  expect(await screen.findByRole('heading', { name: 'No components match' })).toBeInTheDocument()
  expect(screen.queryByText('Your bin is empty')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Clear filter' }))
  expect(onSearchChange).toHaveBeenCalledWith('')
  expect(onCategoryChange).toHaveBeenCalledWith(undefined)
})

test('shows the request error', async () => {
  vi.mocked(listComponentPage).mockRejectedValue(new Error('The bench is on fire'))
  renderList()
  expect(await screen.findByRole('alert')).toHaveTextContent('The bench is on fire')
  expect(screen.queryByTestId('inventory-summary')).not.toBeInTheDocument()
})

test('puts the category and part number under the name', async () => {
  const sensor = makeComponent({ id: 'c', name: 'Ultrasonic sensor', category: 'power', part_number: 'HC-SR04' })
  vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano, sensor]))
  renderList()
  const row = (await screen.findByRole('link', { name: 'Ultrasonic sensor' })).closest('tr')
  if (!row) throw new Error('the component link is not inside a table row')
  expect(within(row).getByText(/power/)).toBeInTheDocument()
  expect(within(row).getByText('HC-SR04')).toBeInTheDocument()
  expect(screen.queryByRole('columnheader', { name: 'Category' })).not.toBeInTheDocument()
  expect(screen.queryByRole('columnheader', { name: 'Part number' })).not.toBeInTheDocument()
})

test('counts the whole bin on the chips and in the summary, not just the page', async () => {
  vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano, holder], {
    total_kinds: 60,
    total_pieces: 310,
    kinds_by_category: { microcontroller: 48, power: 12 },
  }))
  renderList()
  expect(await screen.findByTestId('inventory-summary')).toHaveTextContent('60 kinds of part, 310 pieces in the bin')
  expect(screen.getByRole('radio', { name: 'All, 60 kinds' })).toBeChecked()
  expect(screen.getByRole('radio', { name: 'microcontroller, 48 kinds' })).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: 'power, 12 kinds' })).toBeInTheDocument()
})

test('asks the server for the page in the address and turns pages', async () => {
  vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano, holder], { total_kinds: 52 }))
  const { onPageChange } = renderList({ page: 2, q: 'ar', category: 'power' })
  expect(await screen.findByTestId('page-range')).toHaveTextContent('Showing 26–27 of 52')
  expect(listComponentPage).toHaveBeenCalledWith({ q: 'ar', category: 'power', place: undefined, page: 2, pageSize: 25 })
  expect(screen.getByText(/^Page/)).toHaveTextContent('Page 2 of 3')

  await userEvent.click(screen.getByRole('button', { name: 'Next' }))
  expect(onPageChange).toHaveBeenLastCalledWith(3)
  await userEvent.click(screen.getByRole('button', { name: 'Previous' }))
  expect(onPageChange).toHaveBeenLastCalledWith(1)
})

test('disables Previous on the first page and Next on the last', async () => {
  vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano, holder], { total_kinds: 27 }))
  renderList({ page: 1 })
  expect(await screen.findByRole('button', { name: 'Previous' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled()
})

test('shows no page controls when everything fits on one page', async () => {
  vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano, holder]))
  renderList()
  expect(await screen.findByRole('link', { name: 'Arduino Nano' })).toBeInTheDocument()
  expect(screen.queryByRole('navigation', { name: 'Pages of components' })).not.toBeInTheDocument()
})

test('falls back to the last page when the address points past the end', async () => {
  vi.mocked(listComponentPage).mockResolvedValue(pageOf([], { total_kinds: 30, total_pieces: 30 }))
  const { onPageChange } = renderList({ page: 9 })
  await vi.waitFor(() => expect(onPageChange).toHaveBeenCalledWith(2))
  expect(screen.queryByText('Your bin is empty')).not.toBeInTheDocument()
})

describe('the icon view', () => {
  function tileOf(name: string): HTMLElement {
    const tile = screen.getByRole('link', { name }).closest('li')
    if (!tile) throw new Error('the component link is not inside a tile')
    return tile
  }

  test('starts as a list, and switches to icons and back', async () => {
    vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano, holder]))
    renderList()
    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'List' })).toBeChecked()

    await userEvent.click(screen.getByRole('radio', { name: 'Icons' }))
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Icons' })).toBeChecked()
    expect(screen.getByRole('link', { name: 'Arduino Nano' })).toHaveAttribute('href', '/components/a')

    await userEvent.click(screen.getByRole('radio', { name: 'List' }))
    expect(screen.getByRole('table')).toBeInTheDocument()
  })

  test('stays on when its button is pressed again', async () => {
    vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano]))
    renderList()
    await userEvent.click(await screen.findByRole('radio', { name: 'Icons' }))
    await userEvent.click(screen.getByRole('radio', { name: 'Icons' }))
    expect(screen.getByRole('radio', { name: 'Icons' })).toBeChecked()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  test('shows the drawing, or says there is none', async () => {
    window.localStorage.setItem(componentListViewStorageKey, 'icons')
    vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano, holder]))
    vi.mocked(listComponentDrawings).mockResolvedValue([nanoDrawing])
    renderList()
    expect(await screen.findByTestId('component-picture')).toHaveAttribute(
      'src',
      '/api/components/a/drawing/image?v=2026-12-30T00%3A00%3A00Z',
    )
    expect(within(tileOf('Arduino Nano')).getByTestId('component-picture')).toBeInTheDocument()
    expect(within(tileOf('Arduino Nano')).queryByText('No drawing')).not.toBeInTheDocument()
    expect(within(tileOf('18650 battery holder')).getByText('No drawing')).toBeInTheDocument()
  })

  test('does not claim a drawing is missing before the drawings have loaded', async () => {
    window.localStorage.setItem(componentListViewStorageKey, 'icons')
    vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano]))
    vi.mocked(listComponentDrawings).mockReturnValue(new Promise(() => {}))
    renderList()
    expect(await screen.findByRole('link', { name: 'Arduino Nano' })).toBeInTheDocument()
    expect(screen.queryByText('No drawing')).not.toBeInTheDocument()
  })

  test('gives the category, stock and places of each part', async () => {
    window.localStorage.setItem(componentListViewStorageKey, 'icons')
    const wires = makeComponent({
      id: 'c',
      name: 'Jumper wire',
      category: 'passive',
      quantity: 9,
      stock: [{ location: 'Main Bin', quantity: 6 }, { location: 'Shield Kit', quantity: 3 }],
    })
    vi.mocked(listComponentPage).mockResolvedValue(pageOf([wires, holder]))
    renderList()
    await screen.findByRole('link', { name: 'Jumper wire' })
    expect(tileOf('Jumper wire')).toHaveTextContent('passive')
    expect(tileOf('Jumper wire')).toHaveTextContent('Main Bin +1')
    expect(within(tileOf('Jumper wire')).queryByText(/out of stock/)).not.toBeInTheDocument()
    expect(within(tileOf('18650 battery holder')).getByText(/out of stock/)).toBeInTheDocument()
  })
})

describe('the drawers view', () => {
  const cabinet: ComponentPage['kinds_by_place'] = [
    { location: 'Main Bin', kinds: 2 },
    { location: '', kinds: 1 },
    { location: 'Shield Kit', kinds: 0 },
  ]
  const uno = makeComponent({
    id: 'u',
    name: 'Arduino UNO R3',
    quantity: 3,
    stock: [{ location: 'Main Bin', quantity: 2 }, { location: 'Shield Kit', quantity: 1 }],
  })

  beforeEach(() => window.localStorage.setItem(componentListViewStorageKey, 'drawers'))

  test('shows a shut cabinet, with the drawer for no location last', async () => {
    vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano, holder], { kinds_by_place: cabinet }))
    renderList()
    const drawers = within(await screen.findByRole('radiogroup', { name: 'Drawers' })).getAllByRole('radio')
    expect(drawers.map((drawer) => drawer.getAttribute('aria-label'))).toEqual([
      'Main Bin, 2 kinds',
      'Shield Kit, empty',
      'No location, 1 kind',
    ])
    for (const drawer of drawers) expect(drawer).not.toBeChecked()
    expect(screen.getByText('Open a drawer to see what’s in it.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Arduino Nano' })).not.toBeInTheDocument()
    expect(listComponentPage).toHaveBeenCalledWith(expect.objectContaining({ place: undefined }))
  })

  test('opens a drawer, and shuts the open one when it is pressed again', async () => {
    vi.mocked(listComponentPage).mockResolvedValue(pageOf([uno], { kinds_by_place: cabinet }))
    const { onPlaceChange } = renderList({ place: 'Main Bin' })
    await userEvent.click(await screen.findByRole('radio', { name: 'No location, 1 kind' }))
    expect(onPlaceChange).toHaveBeenLastCalledWith('')
    await userEvent.click(screen.getByRole('radio', { name: 'Main Bin, 2 kinds' }))
    expect(onPlaceChange).toHaveBeenLastCalledWith(undefined)
  })

  test('shows what is in the open drawer, counting the pieces kept there', async () => {
    vi.mocked(listComponentPage).mockResolvedValue(pageOf([uno], { total_pieces: 2, kinds_by_place: cabinet }))
    renderList({ place: 'Main Bin' })
    const tile = (await screen.findByRole('link', { name: 'Arduino UNO R3' })).closest('li')
    if (!tile) throw new Error('the component link is not inside a tile')
    expect(tile).toHaveTextContent('2+1 elsewhere')
    expect(screen.getByRole('radio', { name: 'Main Bin, 2 kinds' })).toBeChecked()
    expect(screen.getByTestId('inventory-summary')).toHaveTextContent('1 kind of part, 2 pieces in Main Bin')
    expect(listComponentPage).toHaveBeenCalledWith(expect.objectContaining({ place: 'Main Bin' }))
  })

  test('shuts a drawer that no longer exists', async () => {
    vi.mocked(listComponentPage).mockResolvedValue(pageOf([], { kinds_by_place: cabinet }))
    const { onPlaceChange } = renderList({ place: 'Lost Box' })
    await vi.waitFor(() => expect(onPlaceChange).toHaveBeenCalledWith(undefined))
    expect(screen.queryByText('Your bin is empty')).not.toBeInTheDocument()
  })

  test('says a drawer has no matches while a search is on', async () => {
    vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano], { kinds_by_place: cabinet }))
    renderList({ q: 'nano' })
    expect(await screen.findByRole('radio', { name: 'Shield Kit, no matches' })).toBeInTheDocument()
    expect(screen.getByText('Open a drawer to see the matches in it.')).toBeInTheDocument()
  })

  test('the other views look in every place, whatever drawer the address names', async () => {
    window.localStorage.setItem(componentListViewStorageKey, 'list')
    vi.mocked(listComponentPage).mockResolvedValue(pageOf([nano], { kinds_by_place: cabinet }))
    renderList({ place: 'Main Bin' })
    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Drawers' })).not.toBeInTheDocument()
    expect(listComponentPage).toHaveBeenCalledWith(expect.objectContaining({ place: undefined }))
  })
})
