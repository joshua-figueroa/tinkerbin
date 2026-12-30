import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { adjustQuantity, ApiError, deleteComponent, getComponent, listCategories, listComponentProjects, listComponents, updateComponent } from '@/api/client'
import { makeComponent } from '@/test/fixtures'
import { renderWithProviders } from '@/test/renderWithProviders'
import { ComponentPage } from './ComponentPage'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  adjustQuantity: vi.fn(),
  getComponent: vi.fn(),
  listCategories: vi.fn(),
  listComponents: vi.fn(),
  updateComponent: vi.fn(),
  deleteComponent: vi.fn(),
  listComponentProjects: vi.fn(),
  listComponentDrawings: vi.fn(async () => []),
  searchFritzingParts: vi.fn(async () => ({ library_ready: true, parts: [] })),
}))

const sensor = makeComponent({ name: 'Ultrasonic distance sensor', quantity: 12 })

beforeEach(() => {
  vi.mocked(adjustQuantity).mockReset()
  vi.mocked(getComponent).mockReset().mockResolvedValue(sensor)
  vi.mocked(listCategories).mockReset().mockResolvedValue(['sensor', 'passive'])
  vi.mocked(listComponents).mockReset().mockResolvedValue([sensor, makeComponent({ id: 'other', stock: [{ location: 'Main Bin', quantity: 12 }] })])
  vi.mocked(updateComponent).mockReset().mockResolvedValue(sensor)
  vi.mocked(deleteComponent).mockReset().mockResolvedValue(undefined)
  vi.mocked(listComponentProjects).mockReset().mockResolvedValue([])
})

async function renderPage() {
  renderWithProviders(<ComponentPage componentId={sensor.id} />)
  return screen.findByRole('heading', { level: 1, name: sensor.name })
}

async function renderEditPage() {
  await renderPage()
  await userEvent.click(screen.getByRole('button', { name: 'Edit details' }))
}

test('opens as something to read, with only the details that are filled in', async () => {
  vi.mocked(getComponent).mockResolvedValue({ ...sensor, manufacturer: '', specs: { voltage: '5V', pins: 4 }, notes: 'Needs a level shifter.' })
  await renderPage()

  expect(screen.getByText('HC-SR04')).toBeInTheDocument()
  expect(screen.queryByText('Elecfreaks')).not.toBeInTheDocument()
  expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual(['voltage', 'pins'])
  expect(screen.getAllByRole('definition').map((definition) => definition.textContent)).toEqual(['5V', '4'])
  expect(screen.getByText('Needs a level shifter.')).toBeInTheDocument()
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Delete component' })).toBeInTheDocument()
})

test('says so when there are no specifications or notes', async () => {
  await renderPage()
  expect(screen.getByText(/No specifications or notes yet/)).toBeInTheDocument()
})

test('shows the saved details on the same page', async () => {
  vi.mocked(updateComponent).mockResolvedValue({ ...sensor, name: 'Distance sensor', notes: 'Works to 4 m.' })
  await renderEditPage()
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

  expect(await screen.findByRole('heading', { level: 1, name: 'Distance sensor' })).toBeInTheDocument()
  expect(await screen.findByText('Works to 4 m.')).toBeInTheDocument()
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Edit details' })).toHaveFocus()

  await userEvent.click(screen.getByRole('button', { name: 'Edit details' }))
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled()
})

// A browser submits the form if the clicked button has become the submit button by the end of the click. jsdom doesn't.
test('does not turn the edit button into the save button', async () => {
  await renderPage()
  const editButton = screen.getByRole('button', { name: 'Edit details' })
  await userEvent.click(editButton)

  expect(screen.getByRole('button', { name: 'Save changes' })).not.toBe(editButton)
})

test('forgets unsaved details on cancel', async () => {
  await renderEditPage()
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus()
  await userEvent.type(screen.getByRole('textbox', { name: 'Notes' }), 'Never mind')
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByText('Never mind')).not.toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Edit details' }))
  expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('')
  expect(updateComponent).not.toHaveBeenCalled()
})

test('keeps unsaved details when the stock changes', async () => {
  vi.mocked(adjustQuantity).mockResolvedValue({ ...sensor, quantity: 13, stock: [{ location: 'B1', quantity: 13 }] })
  await renderEditPage()
  await userEvent.type(screen.getByRole('textbox', { name: 'Notes' }), 'Half written')
  await userEvent.click(screen.getByRole('button', { name: 'Increase quantity in B1' }))
  expect(await screen.findByText('13')).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('Half written')
})

test('leaves stock out of the details form', async () => {
  await renderEditPage()
  expect(screen.queryByRole('spinbutton', { name: 'Quantity' })).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Quantity')).not.toBeInTheDocument()
  expect(screen.queryByRole('combobox', { name: 'Location' })).not.toBeInTheDocument()
})

test('saves the details without any stock, which may have changed since the page loaded', async () => {
  await renderEditPage()
  const nameInput = screen.getByRole('textbox', { name: 'Name' })
  await userEvent.clear(nameInput)
  await userEvent.type(nameInput, 'Distance sensor')
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

  await waitFor(() => expect(updateComponent).toHaveBeenCalledTimes(1))
  expect(updateComponent).toHaveBeenCalledWith(sensor.id, {
    name: 'Distance sensor',
    category: sensor.category,
    manufacturer: sensor.manufacturer,
    part_number: sensor.part_number,
    specs: sensor.specs,
    notes: sensor.notes,
  })
})

test('links to the component that already has the name', async () => {
  vi.mocked(updateComponent).mockRejectedValue(
    new ApiError(409, 'component_exists', 'You already have a component with this name', { name: 'is already in your inventory' }, { existing_component_id: 'other' }),
  )
  await renderEditPage()
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

  expect(await screen.findByText('is already in your inventory')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open the one you have' })).toHaveAttribute('href', '/components/other')
})

test('the stock buttons still change the count shown', async () => {
  vi.mocked(adjustQuantity).mockResolvedValue({ ...sensor, quantity: 13, stock: [{ location: 'B1', quantity: 13 }] })
  await renderPage()
  await userEvent.click(screen.getByRole('button', { name: 'Increase quantity in B1' }))
  expect(await screen.findByText('13')).toBeInTheDocument()
  expect(adjustQuantity).toHaveBeenCalledWith(sensor.id, 'B1', 1)
})

test('adds stock in a place chosen from the ones already in use', async () => {
  vi.mocked(adjustQuantity).mockResolvedValue(sensor)
  await renderPage()
  await userEvent.click(screen.getByRole('button', { name: 'Add a place' }))
  await userEvent.click(screen.getByRole('combobox', { name: 'Location' }))
  await userEvent.click(await screen.findByRole('option', { name: 'Main Bin' }))
  await userEvent.click(screen.getByRole('button', { name: 'Add' }))

  await waitFor(() => expect(adjustQuantity).toHaveBeenCalledWith(sensor.id, 'Main Bin', 1))
})

test('does not delete when the dialog is dismissed', async () => {
  await renderPage()
  await userEvent.click(screen.getByRole('button', { name: 'Delete component' }))
  const dialog = await screen.findByRole('alertdialog', { name: 'Delete Ultrasonic distance sensor?' })
  expect(dialog).toHaveTextContent("This removes it from your inventory. You can't undo this.")

  await userEvent.click(within(dialog).getByRole('button', { name: 'Keep component' }))

  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  expect(deleteComponent).not.toHaveBeenCalled()
})

test('deletes after confirming', async () => {
  await renderPage()
  await userEvent.click(screen.getByRole('button', { name: 'Delete component' }))
  const dialog = await screen.findByRole('alertdialog')

  await userEvent.click(within(dialog).getByRole('button', { name: 'Delete component' }))

  await waitFor(() => expect(deleteComponent).toHaveBeenCalledTimes(1))
  expect(deleteComponent).toHaveBeenCalledWith(sensor.id)
})

test('shows the error when deleting fails', async () => {
  vi.mocked(deleteComponent).mockRejectedValue(new Error('boom'))
  await renderPage()
  await userEvent.click(screen.getByRole('button', { name: 'Delete component' }))
  const dialog = await screen.findByRole('alertdialog')

  await userEvent.click(within(dialog).getByRole('button', { name: 'Delete component' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('boom')
  expect(screen.getByRole('heading', { level: 1, name: 'Ultrasonic distance sensor' })).toBeInTheDocument()
})

test('says which projects list the component before deleting it', async () => {
  vi.mocked(listComponentProjects).mockResolvedValue([{ id: 'p1', title: 'Parking sensor', holds_parts: false }])
  await renderPage()
  await userEvent.click(screen.getByRole('button', { name: 'Delete component' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent('Parking sensor')
  expect(dialog).toHaveTextContent('it will become a part to buy')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Delete component' }))
  await waitFor(() => expect(deleteComponent).toHaveBeenCalledWith(sensor.id))
})

test('does not offer to delete a component while a project holds its parts', async () => {
  vi.mocked(listComponentProjects).mockResolvedValue([
    { id: 'p1', title: 'Parking sensor', holds_parts: true },
    { id: 'p2', title: 'Desk lamp', holds_parts: false },
  ])
  await renderPage()
  await userEvent.click(screen.getByRole('button', { name: 'Delete component' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent('Parking sensor holds parts from this component')
  expect(within(dialog).getByRole('link', { name: 'Parking sensor' })).toHaveAttribute('href', '/projects/p1')
  expect(within(dialog).queryByRole('button', { name: 'Delete component' })).not.toBeInTheDocument()
  expect(deleteComponent).not.toHaveBeenCalled()
})
