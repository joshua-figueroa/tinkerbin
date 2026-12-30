import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { json, mockApi } from '@/test/mockApi'
import { makeComponent, makeProject } from '@/test/fixtures'
import { renderWithProviders } from '@/test/renderWithProviders'
import { ProjectPage } from './ProjectPage'

// jsdom lays nothing out, so the canvas is given a size and the parts are placeholder boxes, 150 wide.
const canvasSize = { width: 1000, height: 500 }
const project = makeProject({
  diagram: JSON.stringify({
    version: 1,
    parts: [{ id: 'left', type: 'box-a', left: 0, top: 0 }, { id: 'right', type: 'box-b', left: 450, top: 0 }],
    connections: [['left:A', 'right:B', 'green']],
  }),
})

beforeEach(() => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(canvasSize.width)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(canvasSize.height)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function openEditor() {
  const api = mockApi()
  api.on('GET', `/api/projects/${project.id}`, json(project))
  api.on('GET', '/api/components', json({ components: [makeComponent()] }))
  api.on('GET', '/api/component-drawings', json({ drawings: [] }))
  renderWithProviders(<ProjectPage projectId={project.id} />)
  await userEvent.click(await screen.findByRole('tab', { name: 'Wiring' }))
  await userEvent.click(screen.getByRole('button', { name: 'Edit diagram' }))
  await screen.findByRole('button', { name: /^left, / })
}

function canvas(): HTMLElement {
  const element = screen.getByRole('dialog').querySelector<HTMLElement>('[data-canvas]')
  if (!element) throw new Error('The canvas is not on screen')
  return element
}

function placeOf(id: string): { x: number; y: number } {
  const part = canvas().querySelector<HTMLElement>(`[data-part-id="${id}"]`)
  const layer = part?.parentElement
  const match = /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\) scale\(([\d.]+)\)/.exec(layer?.style.transform ?? '')
  if (!part || !match) throw new Error(`Can't tell where ${id} is: ${layer?.style.transform}`)
  const [x, y, scale] = match.slice(1).map(Number)
  return { x: x + parseFloat(part.style.left) * scale, y: y + parseFloat(part.style.top) * scale }
}

function zoomShown() {
  return screen.getByRole('group', { name: 'Zoom' })
}

function savedParts(): { id: string; left: number; top: number }[] {
  return JSON.parse((screen.getByLabelText('diagram.json') as HTMLTextAreaElement).value).parts
}

function press(target: Element, from: { x: number; y: number }, to: { x: number; y: number }) {
  fireEvent.pointerDown(target, { pointerId: 1, isPrimary: true, button: 0, clientX: from.x, clientY: from.y })
  fireEvent.pointerMove(target, { pointerId: 1, isPrimary: true, clientX: to.x, clientY: to.y })
  fireEvent.pointerUp(target, { pointerId: 1, isPrimary: true, clientX: to.x, clientY: to.y })
  fireEvent.click(target)
}

test('the diagram opens in the middle of the canvas', async () => {
  await openEditor()
  expect(placeOf('left').x).toBeCloseTo(200)
  expect(placeOf('right').x).toBeCloseTo(650)
  expect(placeOf('left').y).toBeGreaterThan(150)
  expect(zoomShown()).toHaveTextContent('100%')
})

test('the buttons zoom in and out around the middle, and Centre goes back', async () => {
  await openEditor()
  await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
  expect(zoomShown()).toHaveTextContent('80%')
  expect(placeOf('left').x).toBeCloseTo(260)
  await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
  await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
  expect(zoomShown()).toHaveTextContent('125%')
  await userEvent.click(screen.getByRole('button', { name: 'Centre' }))
  expect(zoomShown()).toHaveTextContent('100%')
  expect(placeOf('left').x).toBeCloseTo(200)
})

test('dragging empty space moves the view, not the parts, and keeps what is selected', async () => {
  await openEditor()
  await userEvent.click(screen.getByRole('button', { name: /^left, / }))
  const before = placeOf('left')
  press(canvas(), { x: 10, y: 10 }, { x: 110, y: 60 })
  expect(placeOf('left').x).toBeCloseTo(before.x + 100)
  expect(placeOf('left').y).toBeCloseTo(before.y + 50)
  expect(savedParts()[0]).toMatchObject({ left: 0, top: 0 })
  expect(screen.getByRole('button', { name: /^left, / })).toHaveAttribute('aria-pressed', 'true')

  press(canvas(), { x: 10, y: 10 }, { x: 10, y: 10 })
  expect(screen.getByRole('button', { name: /^left, / })).toHaveAttribute('aria-pressed', 'false')
})

test('scrolling moves the view, and with Ctrl it zooms at the pointer', async () => {
  await openEditor()
  const before = placeOf('left')
  expect(fireEvent.wheel(canvas(), { deltaX: 30, deltaY: 50 })).toBe(false)
  expect(placeOf('left').x).toBeCloseTo(before.x - 30)
  expect(placeOf('left').y).toBeCloseTo(before.y - 50)

  const corner = placeOf('left')
  fireEvent.wheel(canvas(), { deltaY: -100, ctrlKey: true, clientX: corner.x, clientY: corner.y })
  expect(zoomShown()).toHaveTextContent('128%')
  expect(placeOf('left').x).toBeCloseTo(corner.x)
  expect(placeOf('left').y).toBeCloseTo(corner.y)
})

test('two fingers zoom, even when they land on a part, and nothing is moved', async () => {
  await openEditor()
  const part = screen.getByRole('button', { name: /^left, / })
  const finger = { pointerType: 'touch', button: 0 }
  fireEvent.pointerDown(part, { ...finger, pointerId: 1, isPrimary: true, clientX: 200, clientY: 200 })
  fireEvent.pointerDown(part, { ...finger, pointerId: 2, isPrimary: false, clientX: 300, clientY: 200 })
  fireEvent.pointerMove(part, { ...finger, pointerId: 2, isPrimary: false, clientX: 400, clientY: 200 })
  fireEvent.pointerUp(part, { ...finger, pointerId: 2, isPrimary: false, clientX: 400, clientY: 200 })
  fireEvent.pointerUp(part, { ...finger, pointerId: 1, isPrimary: true, clientX: 200, clientY: 200 })
  expect(zoomShown()).toHaveTextContent('200%')
  expect(savedParts()[0]).toMatchObject({ left: 0, top: 0 })
})

test('a dropped part stays where it was dropped, at any zoom', async () => {
  await openEditor()
  await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
  const [left, right] = [placeOf('left'), placeOf('right')]
  press(screen.getByRole('button', { name: /^right, / }), { x: 700, y: 250 }, { x: 780, y: 170 })
  expect(savedParts()[1]).toMatchObject({ left: 550, top: -100 })
  expect(placeOf('right').x).toBeCloseTo(right.x + 80)
  expect(placeOf('right').y).toBeCloseTo(right.y - 80)
  expect(placeOf('left').x).toBeCloseTo(left.x)
})

test('a part moved out of view with the keyboard is followed', async () => {
  await openEditor()
  press(canvas(), { x: 300, y: 10 }, { x: 105, y: 10 })
  expect(placeOf('left').x).toBeCloseTo(5)
  screen.getByRole('button', { name: /^left, / }).focus()
  await userEvent.keyboard('{ArrowLeft>14/}')
  expect(savedParts()[0].left).toBe(-140)
  expect(placeOf('left').x).toBeCloseTo(24)
})

test('a part the keyboard reaches while it is out of view is shown', async () => {
  await openEditor()
  press(canvas(), { x: 10, y: 10 }, { x: 1510, y: 10 })
  expect(placeOf('left').x).toBeGreaterThan(canvasSize.width)
  fireEvent.focus(screen.getByRole('button', { name: /^left, / }))
  expect(placeOf('left').x + 150).toBeLessThanOrEqual(canvasSize.width)
})

test('choosing a connection that is out of view brings it back', async () => {
  await openEditor()
  press(canvas(), { x: 10, y: 10 }, { x: 10, y: 910 })
  expect(placeOf('left').y).toBeGreaterThan(canvasSize.height)
  await userEvent.click(screen.getByRole('button', { name: /^left:A/ }))
  expect(placeOf('left').y).toBeLessThan(canvasSize.height)
})

test('a part added below what is showing is brought into view', async () => {
  await openEditor()
  for (let step = 0; step < 4; step += 1) await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
  await userEvent.click(screen.getByRole('button', { name: 'Add part' }))
  await userEvent.click(screen.getByRole('combobox', { name: 'Part' }))
  await userEvent.click((await screen.findAllByRole('option'))[0])
  await userEvent.type(screen.getByRole('textbox', { name: 'Pins' }), 'VCC, GND')
  await userEvent.click(screen.getByRole('button', { name: 'Add to diagram' }))
  await waitFor(() => expect(savedParts()).toHaveLength(3))
  const { id } = savedParts()[2]
  await waitFor(() => {
    expect(placeOf(id).y).toBeGreaterThanOrEqual(0)
    expect(placeOf(id).y).toBeLessThan(canvasSize.height)
  })
})

test('Beautify shows the whole diagram again', async () => {
  await openEditor()
  press(canvas(), { x: 10, y: 10 }, { x: 1510, y: 910 })
  expect(placeOf('left').x).toBeGreaterThan(canvasSize.width)
  await userEvent.click(screen.getByRole('button', { name: 'Beautify' }))
  for (const id of ['left', 'right']) {
    expect(placeOf(id).x).toBeGreaterThanOrEqual(0)
    expect(placeOf(id).x + 150).toBeLessThanOrEqual(canvasSize.width)
    expect(placeOf(id).y).toBeGreaterThanOrEqual(0)
    expect(placeOf(id).y).toBeLessThan(canvasSize.height)
  }
})

function steps(): string[] | undefined {
  return (JSON.parse((screen.getByLabelText('diagram.json') as HTMLTextAreaElement).value) as { connections: [string, string, string, string[]?][] }).connections[0][3]
}

test('dragging a square handle on a chosen wire bends it, and the arrow keys nudge the bend', async () => {
  await openEditor()
  await userEvent.click(screen.getByRole('button', { name: /^left:A/ }))
  const handle = await screen.findByRole('button', { name: 'Bend the wire, piece 1 of 1' })
  press(handle, { x: 500, y: 250 }, { x: 500, y: 290 })
  expect(steps()).toEqual(['h10', 'v40', '*', 'h-10'])
  expect(savedParts()).toMatchObject([{ left: 0, top: 0 }, { left: 450, top: 0 }])

  const moved = await screen.findByRole('button', { name: 'Bend the wire, piece 2 of 3' })
  moved.focus()
  await userEvent.keyboard('{ArrowUp}{ArrowUp}')
  expect(steps()).toEqual(['h10', 'v20', '*', 'h-10'])
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
  expect(steps()).toEqual(['h10', 'v30', '*', 'h-10'])
})

test('a wire that is not chosen has no handles', async () => {
  await openEditor()
  expect(screen.queryByRole('button', { name: /^Bend the wire/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Move the end/ })).not.toBeInTheDocument()
})
