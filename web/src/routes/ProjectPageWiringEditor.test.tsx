import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import type { Component, ComponentDrawing, Project } from '@/api/types'
import { apiError, json, mockApi } from '@/test/mockApi'
import { makeComponent, makeDrawing, makeProject, makeProjectPart } from '@/test/fixtures'
import { renderWithProviders } from '@/test/renderWithProviders'
import { ProjectPage } from './ProjectPage'

interface SavedDiagram {
  parts: { id: string; type: string; left: number; top: number; rotate?: number; attrs?: Record<string, string> }[]
  connections: [string, string, string, string[]?][]
}

const savedDiagram = JSON.stringify({
  version: 1,
  author: 'Tinkerbin AI draft',
  editor: 'tinkerbin',
  parts: [{ id: 'uno', type: 'wokwi-arduino-uno', left: 0, top: 0 }, { id: 'led1', type: 'wokwi-led', left: 300, top: 0 }],
  connections: [['uno:13', 'led1:A', 'green']],
})
const soilSensor = makeComponent({ id: '55555555-5555-4555-8555-555555555555', name: 'Soil moisture sensor', part_number: 'SEN0193', quantity: 4 })
const soilPart = makeProjectPart({ id: '66666666-6666-4666-8666-666666666666', component_id: soilSensor.id, name: 'Soil moisture sensor', quantity_needed: 1 })
const project = makeProject({ diagram: savedDiagram, wiring_from_ai_draft: true })
const projectUrl = `/api/projects/${project.id}`

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function openEditor(initial: Project = project, components: Component[] = [makeComponent(), soilSensor], drawings: ComponentDrawing[] = []) {
  const api = mockApi()
  api.on('GET', projectUrl, json(initial))
  api.on('GET', '/api/components', json({ components }))
  api.on('GET', '/api/component-drawings', json({ drawings }))
  renderWithProviders(<ProjectPage projectId={project.id} />)
  await userEvent.click(await screen.findByRole('tab', { name: 'Wiring' }))
  await userEvent.click(screen.getByRole('button', { name: 'Edit diagram' }))
  await screen.findByRole('group', { name: /^Editing: Wiring diagram/ })
  return api
}

function diagram(): SavedDiagram {
  return JSON.parse((screen.getByLabelText('diagram.json') as HTMLTextAreaElement).value) as SavedDiagram
}

function part(id: string) {
  return screen.findByRole('button', { name: new RegExp(`^${id}, `) })
}

async function drag(id: string, by: { x: number; y: number }) {
  const button = await part(id)
  fireEvent.pointerDown(button, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
  fireEvent.pointerMove(button, { pointerId: 1, clientX: 100 + by.x, clientY: 100 + by.y })
  fireEvent.pointerUp(button, { pointerId: 1, clientX: 100 + by.x, clientY: 100 + by.y })
  fireEvent.click(button)
}

async function choosePart(name: RegExp) {
  await userEvent.click(screen.getByRole('button', { name: 'Add part' }))
  await userEvent.click(screen.getByRole('combobox', { name: 'Part' }))
  await userEvent.click(await screen.findByRole('option', { name }))
}

test('dragging a part moves it once, can be undone and redone, and saves as the same AI-drafted wiring', async () => {
  const api = await openEditor()
  await drag('led1', { x: 40, y: -25 })
  expect(diagram().parts[1]).toMatchObject({ id: 'led1', left: 340, top: -25 })
  expect(diagram().connections).toEqual([['uno:13', 'led1:A', 'green']])

  await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
  expect(diagram().parts[1]).toMatchObject({ left: 300, top: 0 })
  expect(screen.getByRole('button', { name: 'Save wiring' })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'Redo' }))
  expect(diagram().parts[1]).toMatchObject({ left: 340, top: -25 })

  const edited = (screen.getByLabelText('diagram.json') as HTMLTextAreaElement).value
  api.on('PUT', `${projectUrl}/diagram`, json(makeProject({ diagram: edited, version: 4, wiring_from_ai_draft: true })))
  await userEvent.click(screen.getByRole('button', { name: 'Save wiring' }))
  expect(await screen.findByText('Wiring saved')).toBeInTheDocument()
  expect(api.calls('PUT', `${projectUrl}/diagram`)[0].body).toEqual({ diagram: edited, from_ai_draft: true, version: 3 })
})

test('a press that barely moves selects the part instead of moving it', async () => {
  await openEditor()
  await drag('led1', { x: 2, y: 1 })
  expect(diagram().parts[1]).toMatchObject({ left: 300, top: 0 })
  expect(await part('led1')).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
})

test('the keyboard moves, turns and removes a part', async () => {
  await openEditor()
  ;(await part('led1')).focus()
  await userEvent.keyboard('{ArrowRight}{Shift>}{ArrowDown}{/Shift}r')
  expect(diagram().parts[1]).toMatchObject({ left: 310, top: 1, rotate: 90 })
  await userEvent.keyboard('{Delete}')
  expect(diagram().parts.map(({ id }) => id)).toEqual(['uno'])
  expect(diagram().connections).toEqual([])
  await userEvent.keyboard('{Control>}z{/Control}')
  expect(diagram().parts).toHaveLength(2)
  expect(diagram().connections).toHaveLength(1)
})

test('choosing two pins joins them, and the new wire can be recoloured and removed', async () => {
  await openEditor()
  await userEvent.click(await screen.findByRole('button', { name: 'Pin uno:GND.1' }))
  expect(screen.getByText(/Wiring from/)).toHaveTextContent('Wiring from uno:GND.1. Choose the pin to connect it to.')
  await userEvent.click(screen.getByRole('button', { name: 'Pin led1:C' }))
  expect(diagram().connections[1]).toEqual(['uno:GND.1', 'led1:C', 'black', []])

  const colours = screen.getByRole('group', { name: 'Wire colour' })
  expect(within(colours).getByRole('button', { name: 'black' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(within(colours).getByRole('button', { name: 'blue' }))
  expect(diagram().connections[1][2]).toBe('blue')

  await userEvent.click(screen.getByRole('button', { name: /^uno:13/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Remove wire' }))
  expect(diagram().connections.map(([from]) => from)).toEqual(['uno:GND.1'])
})

test('Escape gives up on a wire', async () => {
  await openEditor()
  await userEvent.click(await screen.findByRole('button', { name: 'Pin uno:12' }))
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByText(/Wiring from/)).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Pin led1:C' }))
  expect(diagram().connections).toHaveLength(1)
})

test('a part from the project is drawn from its part number, and the parts list stays as it is', async () => {
  const api = await openEditor()
  await choosePart(/Ultrasonic distance sensor/)
  expect(screen.getByRole('combobox', { name: 'Drawn as' })).toHaveTextContent('HC-SR04 ultrasonic sensor')
  await userEvent.click(screen.getByRole('button', { name: 'Add to diagram' }))
  expect(diagram().parts[2]).toMatchObject({ id: 'hc-sr041', type: 'wokwi-hc-sr04' })
  expect(await screen.findByRole('button', { name: 'Pin hc-sr041:TRIG' })).toBeInTheDocument()
  expect(api.allCalls().filter((call) => call.method !== 'GET')).toEqual([])
})

test('an inventory part with no drawing asks for its pins and joins the parts list', async () => {
  const api = await openEditor()
  await drag('led1', { x: 40, y: 0 })
  await choosePart(/Soil moisture sensor/)
  expect(screen.getByRole('combobox', { name: 'Drawn as' })).toHaveTextContent('Labelled box')
  expect(screen.getByRole('button', { name: 'Add to diagram' })).toBeDisabled()
  await userEvent.type(screen.getByRole('textbox', { name: 'Pins' }), 'VCC, GND, AOUT')

  const added = makeProjectPart({ id: 'new', component_id: soilSensor.id, name: soilSensor.name, quantity_needed: 1 })
  api.on('POST', `${projectUrl}/parts`, json({ ...project, version: 4, parts: [...project.parts, added] }))
  await userEvent.click(screen.getByRole('button', { name: 'Add to diagram' }))
  await waitFor(() => expect(diagram().parts).toHaveLength(3))
  expect(api.calls('POST', `${projectUrl}/parts`)[0].body).toEqual({ component_id: soilSensor.id, quantity: 1, version: 3 })
  expect(diagram().parts[2]).toMatchObject({ id: 'soil-moisture-sensor1', attrs: { pinNames: 'VCC,GND,AOUT' } })
  // The move made before adding the part is still there.
  expect(diagram().parts[1].left).toBe(340)
  expect(await screen.findByRole('button', { name: 'Pin soil-moisture-sensor1:AOUT' })).toBeInTheDocument()

  await userEvent.type(screen.getByRole('textbox', { name: 'New pins for soil-moisture-sensor1' }), 'DOUT{Enter}')
  expect(await screen.findByRole('button', { name: 'Pin soil-moisture-sensor1:DOUT' })).toBeInTheDocument()

  // Saving goes on top of the version that adding the part made.
  const edited = (screen.getByLabelText('diagram.json') as HTMLTextAreaElement).value
  api.on('PUT', `${projectUrl}/diagram`, json(makeProject({ diagram: edited, version: 5 })))
  await userEvent.click(screen.getByRole('button', { name: 'Save wiring' }))
  await waitFor(() => expect(api.calls('PUT', `${projectUrl}/diagram`)[0].body).toMatchObject({ version: 4 }))
})

test('a project part that is all on the diagram cannot be added again', async () => {
  const placed = JSON.stringify({
    version: 1,
    parts: [{ id: 'soil', type: 'custom-soil', left: 0, top: 0, attrs: { component: soilSensor.id } }],
    connections: [],
  })
  // The project needs two ultrasonic sensors and one soil sensor, which is already placed.
  await openEditor(makeProject({ diagram: placed, parts: [makeProjectPart(), soilPart] }))
  await userEvent.click(screen.getByRole('button', { name: 'Add part' }))
  await userEvent.click(screen.getByRole('combobox', { name: 'Part' }))
  const taken = await screen.findByRole('option', { name: /Soil moisture sensor/ })
  expect(taken).toHaveAttribute('aria-disabled', 'true')
  expect(taken).toHaveTextContent('1 of 1 on the diagram')
  expect(screen.getByRole('option', { name: /Ultrasonic distance sensor/ })).not.toHaveAttribute('aria-disabled', 'true')
})

test('an extra one of a listed part raises the quantity needed', async () => {
  const api = await openEditor()
  await choosePart(/Ultrasonic distance sensor/)
  await userEvent.click(screen.getByRole('checkbox', { name: /raise the parts list from 2 to 3/ }))
  const partUrl = `${projectUrl}/parts/${project.parts[0].id}`
  api.on('PUT', partUrl, json({ ...project, version: 4 }))
  await userEvent.click(screen.getByRole('button', { name: 'Add to diagram' }))
  await waitFor(() => expect(diagram().parts).toHaveLength(3))
  expect(api.calls('PUT', partUrl)[0].body).toMatchObject({ quantity: 3, version: 3 })
})

test('a part that could not join the parts list does not go on the diagram', async () => {
  const api = await openEditor()
  await choosePart(/Soil moisture sensor/)
  await userEvent.type(screen.getByRole('textbox', { name: 'Pins' }), 'VCC')
  api.on('POST', `${projectUrl}/parts`, apiError(500, 'internal', 'Something went wrong'))
  await userEvent.click(screen.getByRole('button', { name: 'Add to diagram' }))
  expect(await screen.findByText('Something went wrong')).toBeInTheDocument()
  expect(diagram().parts).toHaveLength(2)
})

test("matching a box to a component shows that component's drawing and its real pins", async () => {
  const boxed = JSON.stringify({
    version: 1,
    parts: [{ id: 'uno', type: 'wokwi-arduino-uno', left: 0, top: 0 }, { id: 'soil', type: 'custom-soil', left: 400, top: 0 }],
    connections: [['uno:5V', 'soil:VCC', 'red'], ['uno:A0', 'soil:SIG', 'green']],
  })
  const drawing = makeDrawing({ component_id: soilSensor.id, pins: [{ name: 'VCC', x: 5, y: 5 }, { name: 'AOUT', x: 15, y: 5 }] })
  await openEditor(makeProject({ diagram: boxed, parts: [makeProjectPart(), soilPart] }), undefined, [drawing])
  expect(document.querySelector('[data-placeholder-for="custom-soil"]')).not.toBeNull()

  await userEvent.click(await part('soil'))
  await userEvent.click(await screen.findByRole('combobox', { name: 'Component for soil' }))
  // Only the project's parts with a drawing are worth matching to.
  expect(screen.queryByRole('option', { name: 'Ultrasonic distance sensor' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('option', { name: 'Soil moisture sensor' }))

  expect(diagram().parts[1].attrs).toEqual({ component: soilSensor.id })
  const picture = document.querySelector('[data-component-drawing]')
  expect(picture?.tagName).toBe('IMG')
  expect(picture).toHaveAttribute('src', `/api/components/${soilSensor.id}/drawing/image?v=2026-12-29T10%3A00%3A00Z`)
  expect(document.querySelector('[data-placeholder-for]')).toBeNull()
  expect(screen.getByRole('button', { name: 'Pin soil:AOUT' })).toBeInTheDocument()
  // Wires stay, and one to a pin the part doesn't have says so.
  expect(diagram().connections).toHaveLength(2)
  expect(document.querySelector('[data-unknown-pin="SIG"]')).not.toBeNull()
  expect(document.querySelector('[data-unknown-pin="VCC"]')).toBeNull()
})

test('a box can only be matched to a part of the project that the diagram has not used up', async () => {
  const boxed = JSON.stringify({
    version: 1,
    parts: [{ id: 'soil1', type: 'custom-soil', left: 0, top: 0 }, { id: 'soil2', type: 'custom-soil', left: 400, top: 0 }],
    connections: [],
  })
  const drawings = [makeDrawing(), makeDrawing({ component_id: soilSensor.id })]
  // The project needs two ultrasonic sensors and one soil sensor.
  await openEditor(makeProject({ diagram: boxed, parts: [makeProjectPart(), soilPart] }), undefined, drawings)

  await userEvent.click(await part('soil1'))
  await userEvent.click(await screen.findByRole('combobox', { name: 'Component for soil1' }))
  await userEvent.click(screen.getByRole('option', { name: 'Soil moisture sensor' }))

  await userEvent.click(await part('soil2'))
  await userEvent.click(await screen.findByRole('combobox', { name: 'Component for soil2' }))
  expect(screen.getByRole('option', { name: 'Ultrasonic distance sensor' })).toBeInTheDocument()
  expect(screen.queryByRole('option', { name: 'Soil moisture sensor' })).not.toBeInTheDocument()
  await userEvent.keyboard('{Escape}')

  // The part that holds the match still offers it.
  await userEvent.click(await part('soil1'))
  await userEvent.click(await screen.findByRole('combobox', { name: 'Component for soil1' }))
  expect(screen.getByRole('option', { name: 'Soil moisture sensor' })).toBeInTheDocument()
})

test('a box is not offered a component that is not on the parts list', async () => {
  const boxed = JSON.stringify({ version: 1, parts: [{ id: 'soil', type: 'custom-soil', left: 0, top: 0 }], connections: [] })
  await openEditor(makeProject({ diagram: boxed }), undefined, [makeDrawing({ component_id: soilSensor.id })])
  await userEvent.click(await part('soil'))
  expect(screen.getByRole('button', { name: 'Remove from diagram' })).toBeInTheDocument()
  expect(screen.queryByRole('combobox', { name: 'Component for soil' })).not.toBeInTheDocument()
})

test('a part whose component has a drawing is added with it, unless another drawing is chosen', async () => {
  await openEditor(undefined, undefined, [makeDrawing()])
  await choosePart(/Ultrasonic distance sensor/)
  expect(screen.getByRole('combobox', { name: 'Drawn as' })).toHaveTextContent('Its own drawing')
  await userEvent.click(screen.getByRole('button', { name: 'Add to diagram' }))
  expect(diagram().parts[2]).toMatchObject({ type: 'wokwi-hc-sr04', attrs: { component: makeComponent().id } })
  expect(document.querySelector('[data-component-drawing]')).not.toBeNull()
  // The Wokwi drawing has a TRIG pin. This one doesn't.
  expect(screen.queryByRole('button', { name: /Pin hc-sr041:TRIG/ })).not.toBeInTheDocument()

  await choosePart(/Ultrasonic distance sensor/)
  await userEvent.click(screen.getByRole('combobox', { name: 'Drawn as' }))
  await userEvent.click(screen.getByRole('option', { name: 'HC-SR04 ultrasonic sensor' }))
  await userEvent.click(screen.getByRole('button', { name: 'Add to diagram' }))
  expect(diagram().parts[3].attrs).toEqual({})
  expect(await screen.findByRole('button', { name: 'Pin hc-sr042:TRIG' })).toBeInTheDocument()
})

test('a drafted part whose component has no drawing links to where one is chosen', async () => {
  const boxed = JSON.stringify({ version: 1, parts: [{ id: 'soil', type: 'custom-soil', attrs: { component: soilSensor.id } }], connections: [] })
  await openEditor(makeProject({ diagram: boxed }))
  await userEvent.click(await part('soil'))
  expect(await screen.findByRole('link', { name: 'Choose a drawing for Soil moisture sensor' })).toHaveAttribute('href', `/components/${soilSensor.id}`)
  expect(screen.getByRole('textbox', { name: 'New pins for soil' })).toBeInTheDocument()
})

test('saving in the editor closes it', async () => {
  const api = await openEditor()
  await drag('led1', { x: 40, y: 0 })
  const edited = (screen.getByLabelText('diagram.json') as HTMLTextAreaElement).value
  api.on('PUT', `${projectUrl}/diagram`, json(makeProject({ diagram: edited, wiring_from_ai_draft: true, version: 4 })))
  await userEvent.click(screen.getByRole('button', { name: 'Save wiring' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(api.calls('PUT', `${projectUrl}/diagram`)).toHaveLength(1)
  expect(screen.getByText('Wiring saved')).toBeInTheDocument()
})

test('a save the server refuses keeps the editor open and says why', async () => {
  const api = await openEditor()
  await drag('led1', { x: 40, y: 0 })
  api.on('PUT', `${projectUrl}/diagram`, apiError(422, 'validation_failed', 'The diagram is invalid'))
  await userEvent.click(screen.getByRole('button', { name: 'Save wiring' }))
  expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('The diagram is invalid')
})

test('closing the editor with nothing changed needs no answer', async () => {
  await openEditor()
  await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
})

test('closing the editor with changes asks, and discarding puts the diagram back', async () => {
  await openEditor()
  await drag('led1', { x: 40, y: 0 })
  await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  const question = await screen.findByRole('alertdialog', { name: 'Save your changes to the diagram?' })

  await userEvent.click(within(question).getByRole('button', { name: 'Keep editing' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  expect(screen.getByRole('dialog', { name: 'Edit wiring diagram' })).toBeInTheDocument()
  expect(diagram().parts[1].left).toBe(340)

  await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Discard changes' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(diagram().parts[1].left).toBe(300)
  expect(screen.getByRole('button', { name: 'Save wiring' })).toBeDisabled()
})

test('saving from the question saves the wiring and closes the editor', async () => {
  const api = await openEditor()
  await drag('led1', { x: 40, y: 0 })
  const edited = (screen.getByLabelText('diagram.json') as HTMLTextAreaElement).value
  api.on('PUT', `${projectUrl}/diagram`, json(makeProject({ diagram: edited, wiring_from_ai_draft: true, version: 4 })))
  await userEvent.keyboard('{Escape}')
  await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Save wiring' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(api.calls('PUT', `${projectUrl}/diagram`)).toHaveLength(1)
})

const crowdedDiagram = JSON.stringify({
  version: 1,
  parts: [{ id: 'hub', type: 'box-hub', left: 0, top: 0 }, { id: 'lamp', type: 'box-lamp', left: 10, top: 10 }, { id: 'fan', type: 'box-fan', left: 20, top: 5 }],
  connections: [['hub:1', 'lamp:A', 'red', ['v10', '*', 'h-5']], ['fan:B', 'hub:2', 'blue']],
})

function wireEnds() {
  return diagram().connections.map((connection) => connection.slice(0, 3))
}

test('Beautify arranges the diagram, keeps every wire in its pins and is one step to undo', async () => {
  await openEditor({ ...project, diagram: crowdedDiagram })
  await userEvent.click(screen.getByRole('button', { name: 'Beautify' }))
  expect(await screen.findByText('Beautified. Every wire is still in the same pins, and Undo puts it all back.', {}, { timeout: 3000 })).toBeInTheDocument()
  expect(new Set(diagram().parts.map(({ left, top }) => `${left},${top}`)).size).toBe(3)
  expect(wireEnds()).toEqual([['hub:1', 'lamp:A', 'red'], ['fan:B', 'hub:2', 'blue']])
  expect(diagram().connections[0][3]).not.toEqual(['v10', '*', 'h-5'])

  await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
  expect(screen.getByLabelText('diagram.json')).toHaveValue(crowdedDiagram)
  expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
  expect(screen.queryByText(/^Beautified/)).not.toBeInTheDocument()
})

test('Beautify on a finished diagram adds nothing to undo', async () => {
  await openEditor({ ...project, diagram: crowdedDiagram })
  await userEvent.click(screen.getByRole('button', { name: 'Beautify' }))
  const finished = (screen.getByLabelText('diagram.json') as HTMLTextAreaElement).value
  await waitFor(() => expect(screen.getByRole('button', { name: 'Beautify' })).toBeEnabled(), { timeout: 3000 })
  await userEvent.click(screen.getByRole('button', { name: 'Beautify' }))
  expect(screen.getByLabelText('diagram.json')).toHaveValue(finished)
  expect(screen.getByText('The diagram already looks its best.')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
  expect(screen.getByLabelText('diagram.json')).toHaveValue(crowdedDiagram)
})

test('Beautify gives up on a wire being drawn', async () => {
  await openEditor({ ...project, diagram: crowdedDiagram })
  await userEvent.click(await screen.findByRole('button', { name: 'Pin hub:1' }))
  expect(screen.getByText(/^Wiring from/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Beautify' }))
  expect(screen.queryByText(/^Wiring from/)).not.toBeInTheDocument()
  expect(diagram().connections).toHaveLength(2)
})

test('Beautify needs two parts that are not hidden', async () => {
  await openEditor({ ...project, diagram: JSON.stringify({ version: 1, parts: [{ id: 'a', type: 'box-a' }, { id: 'b', type: 'box-b', hide: true }], connections: [] }) })
  await part('a')
  expect(screen.getByRole('button', { name: 'Beautify' })).toBeDisabled()
})

test('Beautify builds the diagram up for a moment: parts first, then wires', async () => {
  await openEditor({ ...project, diagram: crowdedDiagram })
  const canvas = () => screen.getByRole('dialog').querySelector('[data-canvas]')
  await userEvent.click(screen.getByRole('button', { name: 'Beautify' }))
  expect(canvas()).toHaveAttribute('data-building', 'parts')
  expect((await screen.findByText('Beautifying…')).closest('[role="status"]')).not.toBeNull()
  expect(screen.getByRole('button', { name: 'Beautify' })).toBeDisabled()
  expect(screen.queryByText(/^Beautified/)).not.toBeInTheDocument()
  await waitFor(() => expect(canvas()).toHaveAttribute('data-building', 'wires'), { timeout: 2000 })
  // A dash as long as the line, which the animation slides into view.
  for (const line of canvas()?.querySelectorAll('[data-wire] polyline:not([data-pickable])') ?? []) expect(line).toHaveAttribute('pathLength', '1')
  expect(canvas()?.querySelectorAll('[data-wire] polyline:not([data-pickable])').length).toBeGreaterThan(0)
  await waitFor(() => expect(canvas()).not.toHaveAttribute('data-building'), { timeout: 2000 })
  expect(await screen.findByText(/^Beautified/)).toBeInTheDocument()
  expect(screen.queryByText('Beautifying…')).not.toBeInTheDocument()

  await waitFor(() => expect(screen.getByRole('button', { name: 'Beautify' })).toBeEnabled())
  await userEvent.click(screen.getByRole('button', { name: 'Beautify' }))
  expect(canvas()).not.toHaveAttribute('data-building')
})

test('Beautify does not animate for someone who asked for less motion', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('prefers-reduced-motion') }))
  await openEditor({ ...project, diagram: crowdedDiagram })
  await userEvent.click(screen.getByRole('button', { name: 'Beautify' }))
  expect(screen.getByText(/^Beautified/)).toBeInTheDocument()
  expect(screen.getByRole('dialog').querySelector('[data-canvas]')).not.toHaveAttribute('data-building')
})

test('a round handle on a chosen wire moves that end to another pin', async () => {
  await openEditor()
  await userEvent.click(await screen.findByRole('button', { name: /^uno:13/ }))
  await userEvent.click(await screen.findByRole('button', { name: 'Move the end at led1:A' }))
  expect(screen.getByText(/^Moving the end at/)).toHaveTextContent('Moving the end at led1:A. Choose the pin to move it to.')
  await userEvent.click(screen.getByRole('button', { name: 'Pin led1:C' }))
  expect(diagram().connections).toEqual([['uno:13', 'led1:C', 'green']])
  expect(screen.queryByText(/^Moving the end at/)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: /^uno:13/ })).toHaveAttribute('aria-pressed', 'true')

  await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
  expect(diagram().connections).toEqual([['uno:13', 'led1:A', 'green']])
})

test('Escape gives up on moving an end and keeps the wire', async () => {
  await openEditor()
  await userEvent.click(await screen.findByRole('button', { name: /^uno:13/ }))
  await userEvent.click(await screen.findByRole('button', { name: 'Move the end at uno:13' }))
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByText(/^Moving the end at/)).not.toBeInTheDocument()
  expect(diagram().connections).toEqual([['uno:13', 'led1:A', 'green']])
})
