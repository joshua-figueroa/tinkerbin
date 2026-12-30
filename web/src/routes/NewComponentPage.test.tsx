import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { makeComponent, makeDrawing } from '@/test/fixtures'
import { apiError, json, mockApi } from '@/test/mockApi'
import { renderWithProviders } from '@/test/renderWithProviders'
import { NewComponentPage } from './NewComponentPage'

const component = makeComponent({ name: 'ESP32-CAM' })
const drawingUrl = `/api/components/${component.id}/drawing`
const { title, width, height, pins } = makeDrawing({ title: 'ESP32-CAM board' })
const partFile = new File(['zip'], 'cam.fzpz')

afterEach(() => vi.unstubAllGlobals())

async function open() {
  const api = mockApi()
  api.on('GET', '/api/categories', json({ categories: ['sensor', 'other'] }))
  api.on('GET', '/api/components', json({ components: [] }))
  api.on('GET', '/api/fritzing/parts?q=', json({ library_ready: true, parts: [] }))
  api.on('POST', '/api/components', json(component, 201))
  renderWithProviders(<NewComponentPage />)
  await userEvent.type(await screen.findByRole('textbox', { name: 'Name' }), 'ESP32-CAM')
  return api
}

async function importPartFile() {
  await userEvent.click(screen.getByRole('button', { name: 'Choose a drawing' }))
  fireEvent.change(await screen.findByLabelText('Or import a .fzpz part file'), { target: { files: [partFile] } })
}

const create = () => userEvent.click(screen.getByRole('button', { name: 'Create component' }))

test('creates a component with its stock and no drawing', async () => {
  const api = await open()
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Quantity' }), { target: { value: '3' } })
  await create()

  expect(await screen.findByText('Components list stub')).toBeInTheDocument()
  expect(api.calls('POST', '/api/components')[0].body).toMatchObject({ name: 'ESP32-CAM', stock: [{ location: '', quantity: 3 }] })
  expect(api.calls('POST', drawingUrl)).toHaveLength(0)
})

test('starts a component in several places', async () => {
  const api = await open()
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Quantity' }), { target: { value: '3' } })
  await userEvent.type(screen.getByRole('combobox', { name: 'Location' }), 'Main Bin')
  expect(screen.queryByRole('button', { name: /Remove place/ })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Add a place' }))
  await userEvent.type(screen.getByRole('combobox', { name: 'Location 2' }), 'Shelf')
  await userEvent.click(screen.getByRole('button', { name: 'Add a place' }))
  await userEvent.type(screen.getByRole('combobox', { name: 'Location 3' }), ' Desk ')
  await userEvent.click(screen.getByRole('button', { name: 'Remove place 2' }))
  await create()

  expect(await screen.findByText('Components list stub')).toBeInTheDocument()
  expect(api.calls('POST', '/api/components')[0].body).toMatchObject({ stock: [{ location: 'Main Bin', quantity: 3 }, { location: 'Desk', quantity: 1 }] })
})

test('shows a refused place on its own line until the places change', async () => {
  const api = await open()
  api.on('POST', '/api/components', apiError(422, 'validation_failed', 'Some fields are invalid', { fields: { 'stock.1.location': 'is already listed' } }))
  await userEvent.click(screen.getByRole('button', { name: 'Add a place' }))
  await create()

  expect(await screen.findByText('Location is already listed')).toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'Location 2' })).toBeInvalid()
  expect(screen.getByRole('combobox', { name: 'Location' })).toBeValid()
  await userEvent.click(screen.getByRole('button', { name: 'Remove place 1' }))
  expect(screen.queryByText('Location is already listed')).not.toBeInTheDocument()
})

test('shows an imported part file at once and saves it with the new component', async () => {
  const api = await open()
  api.on('POST', '/api/fritzing/part-file', json({ title, width, height, pins, svg: btoa('<svg/>') }))
  api.on('POST', drawingUrl, json(makeDrawing({ source: 'upload' })))
  await importPartFile()

  expect(await screen.findByRole('img', { name: `Drawing of ${title}` })).toHaveAttribute('src', `data:image/svg+xml;base64,${btoa('<svg/>')}`)
  expect(screen.getByText('VCC, GND')).toBeInTheDocument()
  expect(api.calls('POST', '/api/components')).toHaveLength(0)

  await create()
  expect(await screen.findByText('Components list stub')).toBeInTheDocument()
  expect(api.calls('POST', drawingUrl)).toHaveLength(1)
})

test('refuses a bad part file before anything is created, and keeps what was typed', async () => {
  const api = await open()
  api.on('POST', '/api/fritzing/part-file', apiError(422, 'invalid_part', "This part can't be used: it has no breadboard drawing"))
  await importPartFile()

  expect(await screen.findByRole('alert')).toHaveTextContent('it has no breadboard drawing')
  await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('ESP32-CAM')
  expect(api.calls('POST', '/api/components')).toHaveLength(0)
})

test('searches the library for the name typed so far and saves the chosen part', async () => {
  const api = await open()
  api.on('GET', '/api/fritzing/parts?q=ESP32-CAM', json({ library_ready: true, parts: [{ id: 'core/cam.fzp', title, pin_count: 2 }] }))
  api.on('GET', '/api/fritzing/part?id=core%2Fcam.fzp', json({ title, width, height, pins }))
  api.on('PUT', drawingUrl, json(makeDrawing()))
  await userEvent.click(screen.getByRole('button', { name: 'Choose a drawing' }))
  expect(await screen.findByRole('textbox', { name: 'Search Fritzing parts' })).toHaveValue('ESP32-CAM')
  await userEvent.click(screen.getByRole('button', { name: 'Search' }))
  await userEvent.click(await screen.findByRole('button', { name: /ESP32-CAM board 2 pins/ }))
  await userEvent.click(await screen.findByRole('button', { name: 'Use this drawing' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

  await create()
  expect(await screen.findByText('Components list stub')).toBeInTheDocument()
  expect(api.calls('PUT', drawingUrl)[0].body).toEqual({ library_part_id: 'core/cam.fzp' })
})

test('a removed drawing is not saved', async () => {
  const api = await open()
  api.on('POST', '/api/fritzing/part-file', json({ title, width, height, pins, svg: '' }))
  await importPartFile()
  await userEvent.click(await screen.findByRole('button', { name: 'Remove drawing' }))
  expect(await screen.findByText(/No drawing yet/)).toBeInTheDocument()

  await create()
  expect(await screen.findByText('Components list stub')).toBeInTheDocument()
  expect(api.calls('POST', drawingUrl)).toHaveLength(0)
})

test('says when the component was added but its drawing was not', async () => {
  const api = await open()
  api.on('POST', '/api/fritzing/part-file', json({ title, width, height, pins, svg: '' }))
  api.on('POST', drawingUrl, apiError(500, 'internal', 'Something went wrong'))
  await importPartFile()
  await screen.findByRole('button', { name: 'Remove drawing' })
  await create()

  expect(await screen.findByRole('alert')).toHaveTextContent('The component was added, but its drawing was not saved: Something went wrong')
  expect(screen.getByRole('link', { name: 'Open the component to try again' })).toHaveAttribute('href', `/components/${component.id}`)
  expect(screen.queryByRole('button', { name: 'Create component' })).not.toBeInTheDocument()
})
