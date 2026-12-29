import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { apiError, json, mockApi } from '@/test/mockApi'
import { makeComponent, makeProject, makeProjectPart, makePurchase } from '@/test/fixtures'
import { renderWithProviders } from '@/test/renderWithProviders'
import { ProjectPage } from './ProjectPage'

const project = makeProject()
const projectUrl = `/api/projects/${project.id}`
const sensorPart = makeProjectPart()
const buzzer = makePurchase()
const led = makeComponent({ id: '55555555-5555-4555-8555-555555555555', name: 'Red LED', category: 'passive', quantity: 40 })

function setup(initial = project) {
  const api = mockApi()
  api.on('GET', projectUrl, json(initial))
  api.on('GET', '/api/components', json({ components: [makeComponent(), led] }))
  api.on('GET', '/api/categories', json({ categories: ['sensor', 'passive', 'actuator'] }))
  renderWithProviders(<ProjectPage projectId={project.id} />)
  return api
}

async function loaded() {
  return screen.findByRole('heading', { level: 1, name: project.title })
}

function partRow(name: string): HTMLElement {
  const row = screen.getByText(name).closest('li')
  if (!row) throw new Error(`Missing row for ${name}`)
  return row
}

test('shows loading, then the project with needed, in stock and short for each part', async () => {
  const api = mockApi()
  let finishLoading: (response: Response) => void = () => undefined
  api.on('GET', projectUrl, () => new Promise<Response>((resolve) => { finishLoading = resolve }))
  api.on('GET', '/api/components', json({ components: [] }))
  renderWithProviders(<ProjectPage projectId={project.id} />)
  expect(await screen.findByText('Loading project…')).toBeInTheDocument()

  finishLoading(json(makeProject({ parts: [makeProjectPart({ quantity_needed: 5, in_stock: 2, short: 3 }), buzzer] })))
  await loaded()
  expect(screen.getByText(project.description)).toBeInTheDocument()
  const row = partRow(sensorPart.name)
  expect(within(row).getByLabelText(`Needed quantity for ${sensorPart.name}`)).toHaveValue(5)
  expect(row).toHaveTextContent('In stock 2')
  expect(row).toHaveTextContent('Short 3')
  expect(partRow(buzzer.name)).not.toHaveTextContent('In stock')
})

test('says when a project is missing and when loading fails', async () => {
  const api = mockApi()
  api.on('GET', projectUrl, apiError(404, 'not_found', 'Project not found'))
  api.on('GET', '/api/components', json({ components: [] }))
  const { unmount } = renderWithProviders(<ProjectPage projectId={project.id} />)
  expect(await screen.findByText('Project not found')).toBeInTheDocument()
  unmount()

  api.on('GET', projectUrl, apiError(500, 'internal', 'An unexpected error occurred'))
  renderWithProviders(<ProjectPage projectId={project.id} />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load this project')
  api.on('GET', projectUrl, json(project))
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await loaded()
})

test('shows an empty parts list', async () => {
  setup(makeProject({ parts: [] }))
  await loaded()
  expect(screen.getByText(/No parts yet/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Take parts from stock' })).not.toBeInTheDocument()
})

test('changes the status with the current version', async () => {
  const api = setup()
  api.on('PUT', projectUrl, json(makeProject({ status: 'building', version: 4 })))
  await loaded()
  expect(screen.getByRole('radio', { name: 'Planned' })).toBeChecked()
  await userEvent.click(screen.getByRole('radio', { name: 'Building' }))
  await waitFor(() => expect(screen.getByRole('radio', { name: 'Building' })).toBeChecked())
  expect(api.calls('PUT', projectUrl)[0]?.body).toEqual({
    title: project.title, description: project.description, difficulty: 'beginner', status: 'building', notes: '', version: 3,
  })
})

test('moves the status before the server answers, and puts it back if the save fails', async () => {
  const api = setup()
  let refuse: (response: Response) => void = () => undefined
  api.on('PUT', projectUrl, () => new Promise<Response>((resolve) => { refuse = resolve }))
  await loaded()

  await userEvent.click(screen.getByRole('radio', { name: 'Finished' }))
  expect(screen.getByRole('radio', { name: 'Finished' })).toBeChecked()
  expect(screen.getByRole('radio', { name: 'Finished' })).toBeEnabled()

  // A second click while the first is saving is ignored.
  await userEvent.click(screen.getByRole('radio', { name: 'Building' }))
  expect(screen.getByRole('radio', { name: 'Finished' })).toBeChecked()
  expect(api.calls('PUT', projectUrl)).toHaveLength(1)

  refuse(apiError(500, 'internal', 'The database is offline'))
  expect(await screen.findByRole('alert')).toHaveTextContent('The database is offline')
  expect(screen.getByRole('radio', { name: 'Planned' })).toBeChecked()
})

test('edits the title and description', async () => {
  const api = setup()
  api.on('PUT', projectUrl, json(makeProject({ title: 'Garage parking sensor', version: 4 })))
  await loaded()
  await userEvent.click(screen.getByRole('button', { name: 'Edit details' }))
  const title = screen.getByLabelText('Title')
  await userEvent.clear(title)
  await userEvent.type(title, 'Garage parking sensor')
  await userEvent.click(screen.getByRole('button', { name: 'Save details' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Garage parking sensor' })).toBeInTheDocument()
  expect(api.calls('PUT', projectUrl)[0]?.body).toMatchObject({ title: 'Garage parking sensor', status: 'planned', version: 3 })
})

test('turns the header into a form instead of repeating the details below it', async () => {
  const api = setup()
  await loaded()
  await userEvent.click(screen.getByRole('button', { name: 'Edit details' }))
  expect(screen.getByLabelText('Title')).toHaveFocus()
  expect(screen.getByLabelText('Title')).toHaveValue(project.title)
  // The description is only in the form now, not also as text on the page.
  expect(screen.getAllByText(project.description)).toEqual([screen.getByLabelText('Description')])
  expect(screen.queryByRole('button', { name: 'Edit details' })).not.toBeInTheDocument()

  await userEvent.type(screen.getByLabelText('Title'), ' changed')
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await loaded()
  expect(screen.getByText(project.description)).toBeInTheDocument()
  expect(screen.queryByLabelText('Title')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Edit details' })).toHaveFocus()
  expect(api.calls('PUT', projectUrl)).toHaveLength(0)
})

test('takes parts from stock and then shows what the project holds', async () => {
  const api = setup()
  api.on('POST', `${projectUrl}/take-parts`, json(makeProject({ version: 4, parts: [makeProjectPart({ quantity_taken: 2, in_stock: 10 }), buzzer] })))
  await loaded()
  expect(screen.queryByRole('button', { name: 'Return parts to stock' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Take parts from stock' }))
  await waitFor(() => expect(partRow(sensorPart.name)).toHaveTextContent('Holding 2 of 2'))
  expect(api.calls('POST', `${projectUrl}/take-parts`)[0]?.body).toEqual({ version: 3 })
  expect(screen.getByText('1 part, held')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Return parts to stock' })).toBeEnabled()
  // Nothing is left to take, so there is no take button.
  expect(screen.queryByRole('button', { name: /^Take/ })).not.toBeInTheDocument()
})

test('shows where held parts came from, with quantities only when there are several places', async () => {
  setup(makeProject({ parts: [
    makeProjectPart({ quantity_taken: 2, taken_from: [{ location: 'Main Bin', quantity: 2 }] }),
    makeProjectPart({ id: 'led-part', component_id: led.id, name: led.name, quantity_needed: 3, quantity_taken: 3, taken_from: [{ location: 'Shield Kit', quantity: 1 }, { location: '', quantity: 2 }] }),
  ] }))
  await loaded()
  expect(within(partRow(sensorPart.name)).getByTitle('Main Bin')).toBeInTheDocument()
  expect(within(partRow(led.name)).getByTitle('1 Shield Kit, 2 no location')).toBeInTheDocument()
  expect(screen.getByText('2 parts, all held')).toBeInTheDocument()
})

test('ignores a second click while a take is in flight', async () => {
  const api = setup()
  let finishTake: (response: Response) => void = () => undefined
  api.on('POST', `${projectUrl}/take-parts`, () => new Promise<Response>((resolve) => { finishTake = resolve }))
  await loaded()
  const button = screen.getByRole('button', { name: 'Take parts from stock' })
  await userEvent.click(button)
  await waitFor(() => expect(button).toBeDisabled())
  await userEvent.click(button)
  expect(api.calls('POST', `${projectUrl}/take-parts`)).toHaveLength(1)
  finishTake(json(makeProject({ version: 4, parts: [makeProjectPart({ quantity_taken: 2 })] })))
  await waitFor(() => expect(partRow(sensorPart.name)).toHaveTextContent('Holding 2 of 2'))
})

test('sends one request for two clicks in the same tick', async () => {
  const api = setup()
  api.on('POST', `${projectUrl}/take-parts`, json(makeProject({ version: 4, parts: [makeProjectPart({ quantity_taken: 2 })] })))
  await loaded()
  const button = screen.getByRole('button', { name: 'Take parts from stock' })
  fireEvent.click(button)
  fireEvent.click(button)
  await waitFor(() => expect(partRow(sensorPart.name)).toHaveTextContent('Holding 2 of 2'))
  expect(api.calls('POST', `${projectUrl}/take-parts`)).toHaveLength(1)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('names the short parts when a take is refused and changes nothing', async () => {
  const api = setup()
  api.on('POST', `${projectUrl}/take-parts`, apiError(409, 'insufficient_stock', 'Not enough parts in stock. Nothing was taken', {
    details: { short_parts: [{ part_id: sensorPart.id, component_id: sensorPart.component_id, name: sensorPart.name, needed: 2, in_stock: 1, short: 1 }] },
  }))
  api.on('GET', projectUrl, json(makeProject({ parts: [makeProjectPart({ in_stock: 1, short: 1 }), buzzer] })))
  await loaded()
  await userEvent.click(screen.getByRole('button', { name: 'Take parts from stock' }))
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Not enough parts in stock. Nothing was taken')
  expect(alert).toHaveTextContent(`${sensorPart.name}: need 2, 1 in stock, short 1`)
  expect(partRow(sensorPart.name)).not.toHaveTextContent('Holding')
})

test('offers to take the remaining parts and to return what is held', async () => {
  const holding = makeProject({ parts: [makeProjectPart({ quantity_needed: 3, quantity_taken: 2, in_stock: 10 })] })
  const api = setup(holding)
  api.on('POST', `${projectUrl}/return-parts`, json(makeProject({ version: 4, parts: [makeProjectPart({ quantity_needed: 3, in_stock: 12 })] })))
  await loaded()
  expect(partRow(sensorPart.name)).toHaveTextContent('Holding 2 of 3')
  expect(screen.getByRole('button', { name: 'Take remaining parts' })).toBeEnabled()
  // A held line can't be removed until its parts are returned.
  expect(screen.getByRole('button', { name: `Remove ${sensorPart.name}` })).toBeDisabled()
  expect(screen.getByTitle('Return parts to stock before removing this part')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Return parts to stock' }))
  await waitFor(() => expect(partRow(sensorPart.name)).not.toHaveTextContent('Holding'))
  expect(api.calls('POST', `${projectUrl}/return-parts`)[0]?.body).toEqual({ version: 3 })
  expect(screen.getByRole('button', { name: 'Take parts from stock' })).toBeEnabled()
})

test('changes a needed quantity and removes a part', async () => {
  const api = setup()
  const partUrl = `${projectUrl}/parts/${sensorPart.id}`
  api.on('PUT', partUrl, json(makeProject({ version: 4, parts: [makeProjectPart({ quantity_needed: 4 }), buzzer] })))
  api.on('DELETE', `${partUrl}?version=4`, json(makeProject({ version: 5, parts: [buzzer] })))
  await loaded()
  const quantity = screen.getByLabelText(`Needed quantity for ${sensorPart.name}`)
  expect(screen.queryByRole('button', { name: `Update ${sensorPart.name}` })).not.toBeInTheDocument()
  await userEvent.clear(quantity)
  await userEvent.type(quantity, '4')
  // Update takes the place of Remove until the new quantity is saved.
  expect(screen.queryByRole('button', { name: `Remove ${sensorPart.name}` })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: `Update ${sensorPart.name}` }))
  await waitFor(() => expect(api.calls('PUT', partUrl)).toHaveLength(1))
  expect(api.calls('PUT', partUrl)[0]?.body).toEqual({ quantity: 4, version: 3 })

  await userEvent.click(await screen.findByRole('button', { name: `Remove ${sensorPart.name}` }))
  await waitFor(() => expect(screen.queryByRole('link', { name: sensorPart.name })).not.toBeInTheDocument())
  expect(api.calls('DELETE', `${partUrl}?version=4`)).toHaveLength(1)
})

test('shows the server message when a held part cannot be lowered', async () => {
  const api = setup(makeProject({ parts: [makeProjectPart({ quantity_needed: 3, quantity_taken: 3 })] }))
  api.on('PUT', `${projectUrl}/parts/${sensorPart.id}`, apiError(409, 'part_held', 'This project holds this part. Return parts to stock before removing it or lowering its quantity'))
  await loaded()
  const quantity = screen.getByLabelText(`Needed quantity for ${sensorPart.name}`)
  await userEvent.clear(quantity)
  await userEvent.type(quantity, '1')
  await userEvent.click(screen.getByRole('button', { name: `Update ${sensorPart.name}` }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Return parts to stock before removing it')
})

test('adds a part to buy', async () => {
  const api = setup()
  api.on('POST', `${projectUrl}/parts`, json(makeProject({ version: 4, parts: [sensorPart, buzzer, makePurchase({ id: 'new', name: '9V battery clip', quantity_needed: 2 })] })))
  await loaded()
  await userEvent.click(screen.getByRole('radio', { name: 'To buy' }))
  await userEvent.type(screen.getByLabelText('Part name'), '9V battery clip')
  const quantity = screen.getByLabelText('Quantity')
  await userEvent.clear(quantity)
  await userEvent.type(quantity, '2')
  await userEvent.click(screen.getByRole('button', { name: 'Add part' }))
  expect(await screen.findByText('9V battery clip')).toBeInTheDocument()
  expect(api.calls('POST', `${projectUrl}/parts`)[0]?.body).toEqual({ name: '9V battery clip', quantity: 2, version: 3 })
})

test('adds a part from the inventory, leaving out components already listed', async () => {
  const api = setup()
  api.on('POST', `${projectUrl}/parts`, json(makeProject({ version: 4, parts: [sensorPart, makeProjectPart({ id: 'led-part', component_id: led.id, name: led.name, category: 'passive', quantity_needed: 1, in_stock: 40 }), buzzer] })))
  await loaded()
  await userEvent.click(screen.getByRole('combobox', { name: 'Component' }))
  expect(screen.queryByRole('option', { name: new RegExp(sensorPart.name) })).not.toBeInTheDocument()
  await userEvent.click(await screen.findByRole('option', { name: /Red LED/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Add part' }))
  expect(await screen.findByRole('link', { name: 'Red LED' })).toBeInTheDocument()
  expect(api.calls('POST', `${projectUrl}/parts`)[0]?.body).toEqual({ component_id: led.id, quantity: 1, version: 3 })
})

test('turns a bought part into a new inventory component', async () => {
  const api = setup()
  const url = `${projectUrl}/parts/${buzzer.id}/add-to-inventory`
  api.on('POST', url, json(makeProject({ version: 4, parts: [sensorPart, makeProjectPart({ id: buzzer.id, component_id: 'new-component', name: 'Piezo buzzer', category: 'other', quantity_needed: 1, in_stock: 3 })] })))
  await loaded()
  await userEvent.click(screen.getByRole('button', { name: `Add ${buzzer.name} to inventory` }))
  expect(screen.getByLabelText('Component name')).toHaveValue(buzzer.name)
  const bought = screen.getByLabelText('Quantity bought')
  expect(bought).toHaveValue(1)
  await userEvent.clear(bought)
  await userEvent.type(bought, '3')
  await userEvent.click(screen.getByRole('button', { name: 'Add to inventory' }))
  expect(await screen.findByRole('link', { name: 'Piezo buzzer' })).toBeInTheDocument()
  expect(api.calls('POST', url)[0]?.body).toEqual({ name: 'Piezo buzzer', category: 'other', quantity: 3, version: 3 })
})

test('links a bought part to a component that is already in the inventory', async () => {
  const api = setup()
  const url = `${projectUrl}/parts/${buzzer.id}/add-to-inventory`
  api.on('POST', url, json(makeProject({ version: 4, parts: [sensorPart, makeProjectPart({ id: buzzer.id, component_id: led.id, name: led.name, category: 'passive', in_stock: 40 })] })))
  await loaded()
  await userEvent.click(screen.getByRole('button', { name: `Add ${buzzer.name} to inventory` }))
  await userEvent.click(screen.getByRole('radio', { name: 'It is already in my inventory' }))
  await userEvent.click(screen.getByRole('combobox', { name: 'Inventory component' }))
  await userEvent.click(await screen.findByRole('option', { name: /Red LED/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Add to inventory' }))
  await waitFor(() => expect(api.calls('POST', url)).toHaveLength(1))
  expect(api.calls('POST', url)[0]?.body).toEqual({ component_id: led.id, version: 3 })
})

test('saves plain text notes and marks unsaved changes', async () => {
  const api = setup()
  api.on('PUT', projectUrl, json(makeProject({ notes: 'Use the 5V rail.', version: 4 })))
  await loaded()
  await userEvent.click(screen.getByRole('tab', { name: 'Notes' }))
  const notes = screen.getByRole('textbox', { name: 'Notes' })
  expect(screen.getByRole('button', { name: 'Save notes' })).toBeDisabled()
  await userEvent.type(notes, 'Use the 5V rail.')
  expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Save notes' }))
  expect(await screen.findByText('Notes saved')).toBeInTheDocument()
  expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()
  expect(api.calls('PUT', projectUrl)[0]?.body).toMatchObject({ notes: 'Use the 5V rail.', status: 'planned', version: 3 })
})

test('keeps unsaved notes when switching tabs', async () => {
  setup()
  await loaded()
  await userEvent.click(screen.getByRole('tab', { name: 'Notes' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Notes' }), 'draft')
  await userEvent.click(screen.getByRole('tab', { name: 'Parts' }))
  // The tab says there are unsaved changes, for screen readers.
  await userEvent.click(screen.getByRole('tab', { name: /^Notes.*unsaved changes/ }))
  expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('draft')
})

test('warns before leaving the tab with unsaved notes', async () => {
  setup()
  await loaded()
  const leave = () => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  expect(leave()).toBe(false)
  await userEvent.click(screen.getByRole('tab', { name: 'Notes' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Notes' }), 'draft')
  expect(leave()).toBe(true)
})

test('does not overwrite a newer version: it says so, keeps the text and offers the latest', async () => {
  const api = setup()
  api.on('PUT', projectUrl, apiError(409, 'project_changed', 'This project was changed somewhere else. Reload it to see the latest version'))
  await loaded()
  await userEvent.click(screen.getByRole('tab', { name: 'Notes' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Notes' }), 'my draft')
  await userEvent.click(screen.getByRole('button', { name: 'Save notes' }))
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('changed in another tab or window')
  expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('my draft')

  api.on('GET', projectUrl, json(makeProject({ title: 'Renamed elsewhere', version: 9 })))
  await userEvent.click(screen.getByRole('button', { name: 'Load latest version' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Renamed elsewhere' })).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  // The draft survives the reload, and the next save carries the new version.
  expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('my draft')
  api.on('PUT', projectUrl, json(makeProject({ title: 'Renamed elsewhere', notes: 'my draft', version: 10 })))
  await userEvent.click(screen.getByRole('button', { name: 'Save notes' }))
  await waitFor(() => expect(api.calls('PUT', projectUrl)).toHaveLength(2))
  expect(api.calls('PUT', projectUrl)[1]?.body).toMatchObject({ title: 'Renamed elsewhere', notes: 'my draft', version: 9 })
})

test('deletes a project that holds nothing after one confirmation', async () => {
  const api = setup()
  api.on('DELETE', projectUrl, new Response(null, { status: 204 }))
  await loaded()
  await userEvent.click(screen.getByRole('button', { name: 'Delete project' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent('Stock is not changed')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Delete project' }))
  expect(await screen.findByText('Projects list stub')).toBeInTheDocument()
  expect(api.calls('DELETE', projectUrl)).toHaveLength(1)
})

test.each([
  ['Return parts and delete', 'true'],
  ['Delete without returning', 'false'],
])('asks what to do with held parts when deleting: %s', async (choice, flag) => {
  const api = setup(makeProject({ parts: [makeProjectPart({ quantity_taken: 2 })] }))
  api.on('DELETE', `${projectUrl}?return_parts=${flag}`, new Response(null, { status: 204 }))
  await loaded()
  await userEvent.click(screen.getByRole('button', { name: 'Delete project' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent('holds parts from stock')
  expect(within(dialog).queryByRole('button', { name: 'Delete project' })).not.toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('button', { name: choice }))
  expect(await screen.findByText('Projects list stub')).toBeInTheDocument()
  expect(api.calls('DELETE', `${projectUrl}?return_parts=${flag}`)).toHaveLength(1)
})

test('never sends a stock change on load', async () => {
  const api = setup()
  await loaded()
  await waitFor(() => expect(api.calls('GET', '/api/components')).toHaveLength(1))
  expect(api.allCalls().filter((call) => call.method !== 'GET')).toHaveLength(0)
  vi.unstubAllGlobals()
})
