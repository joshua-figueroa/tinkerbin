import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import type { ComponentDrawing } from '@/api/types'
import { makeComponent, makeDrawing } from '@/test/fixtures'
import { apiError, json, mockApi } from '@/test/mockApi'
import { renderWithProviders } from '@/test/renderWithProviders'
import { ComponentDrawingPanel } from './ComponentDrawingPanel'

const component = makeComponent()
const drawingUrl = `/api/components/${component.id}/drawing`
const relay = { id: 'core/hc-sr04.fzp', title: 'HC-SR04 Ultrasonic Distance Sensor', pin_count: 2 }

afterEach(() => vi.unstubAllGlobals())

function open({ drawings = [], libraryReady = true }: { drawings?: ComponentDrawing[]; libraryReady?: boolean } = {}) {
  const api = mockApi()
  api.on('GET', '/api/component-drawings', json({ drawings }))
  api.on('GET', '/api/fritzing/parts?q=', json({ library_ready: libraryReady, parts: [] }))
  renderWithProviders(<ComponentDrawingPanel component={component} />)
  return api
}

test('finds a part in the library, shows its pins, and uses it', async () => {
  const api = open()
  expect(await screen.findByText(/No drawing yet/)).toBeInTheDocument()
  expect(screen.queryByRole('search')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Choose a drawing' }))
  const box = await screen.findByRole('textbox', { name: 'Search Fritzing parts' })
  expect(box).toHaveValue('HC-SR04')
  // Nothing is searched for until asked.
  expect(api.allCalls().filter((call) => call.url.startsWith('/api/fritzing/parts')).map((call) => call.url)).toEqual(['/api/fritzing/parts?q='])

  api.on('GET', '/api/fritzing/parts?q=HC-SR04', json({ library_ready: true, parts: [relay] }))
  const { title, width, height, pins } = makeDrawing()
  api.on('GET', '/api/fritzing/part?id=core%2Fhc-sr04.fzp', json({ title, width, height, pins }))
  await userEvent.click(screen.getByRole('button', { name: 'Search' }))
  await userEvent.click(await screen.findByRole('button', { name: /HC-SR04 Ultrasonic Distance Sensor 2 pins/ }))
  expect(await screen.findByRole('img', { name: `Drawing of ${title}` })).toHaveAttribute('src', '/api/fritzing/part/image?id=core%2Fhc-sr04.fzp')
  expect(screen.getByText('VCC, GND')).toBeInTheDocument()

  api.on('PUT', drawingUrl, json(makeDrawing()))
  api.on('GET', '/api/component-drawings', json({ drawings: [makeDrawing()] }))
  await userEvent.click(screen.getByRole('button', { name: 'Use this drawing' }))
  expect(await screen.findByText(/from Fritzing, CC BY-SA 3.0/)).toBeInTheDocument()
  expect(api.calls('PUT', drawingUrl)[0].body).toEqual({ library_part_id: relay.id })
  expect(screen.queryByRole('textbox', { name: 'Search Fritzing parts' })).not.toBeInTheDocument()
})

test('without the library it says how to get it, and a part file can still be imported', async () => {
  const api = open({ libraryReady: false })
  await userEvent.click(await screen.findByRole('button', { name: 'Choose a drawing' }))
  expect(await screen.findByText('make fritzing-parts')).toBeInTheDocument()
  expect(screen.queryByRole('search')).not.toBeInTheDocument()

  const input = screen.getByLabelText('Import a .fzpz file')
  const file = new File(['zip'], 'cam.fzpz')
  api.on('POST', drawingUrl, apiError(422, 'invalid_part', "This part can't be used: it has no breadboard drawing"))
  fireEvent.change(input, { target: { files: [file] } })
  expect(await screen.findByRole('alert')).toHaveTextContent('it has no breadboard drawing')

  api.on('POST', drawingUrl, json(makeDrawing({ source: 'upload' })))
  api.on('GET', '/api/component-drawings', json({ drawings: [makeDrawing({ source: 'upload', title: 'ESP32-CAM' })] }))
  fireEvent.change(input, { target: { files: [file] } })
  expect(await screen.findByText(/“ESP32-CAM”, imported from a Fritzing part file/)).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('a drawing can be changed or removed', async () => {
  const api = open({ drawings: [makeDrawing()] })
  await userEvent.click(await screen.findByRole('button', { name: 'Change drawing' }))
  expect(await screen.findByRole('textbox', { name: 'Search Fritzing parts' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

  api.on('DELETE', drawingUrl, () => new Response(null, { status: 204 }))
  api.on('GET', '/api/component-drawings', json({ drawings: [] }))
  await userEvent.click(screen.getByRole('button', { name: 'Remove drawing' }))
  expect(await screen.findByText(/No drawing yet/)).toBeInTheDocument()
  await waitFor(() => expect(api.calls('DELETE', drawingUrl)).toHaveLength(1))
})

test('an AI result survives closing the dialog, until it is used', async () => {
  const api = open()
  api.on('GET', '/api/fritzing/drawing-draft-status', json({ available: true, provider: 'anthropic', web_research: true }))
  const { title, width, height, pins } = makeDrawing()
  api.on('POST', '/api/fritzing/drawing-drafts', json({
    kind: 'drawn', title, width, height, pins, width_mm: 45, height_mm: 20, size_confirmed: true,
    svg: 'PHN2Zy8+', archive: 'emlw', unconfirmed: [], sources: [], source_notes: '',
  }))
  await userEvent.click(await screen.findByRole('button', { name: 'Choose a drawing' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Find or draw with AI' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Find or draw' }))
  expect(await screen.findByText('Check the drawing')).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByText('Check the drawing')).not.toBeInTheDocument())
  await userEvent.click(screen.getByRole('button', { name: 'Choose a drawing' }))
  expect(await screen.findByText('Check the drawing')).toBeInTheDocument()
  expect(api.calls('POST', '/api/fritzing/drawing-drafts')).toHaveLength(1)

  api.on('POST', `${drawingUrl}/custom`, json(makeDrawing({ source: 'generated' })))
  api.on('GET', '/api/component-drawings', json({ drawings: [makeDrawing({ source: 'generated' })] }))
  await userEvent.click(screen.getByRole('button', { name: 'Use this drawing' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Change drawing' }))
  expect(await screen.findByRole('textbox', { name: 'Search Fritzing parts' })).toBeInTheDocument()
})
