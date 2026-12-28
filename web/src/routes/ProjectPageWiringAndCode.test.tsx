import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { apiError, json, mockApi } from '@/test/mockApi'
import { makeProject } from '@/test/fixtures'
import { renderWithProviders } from '@/test/renderWithProviders'
import { ProjectPage } from './ProjectPage'

const savedDiagram = JSON.stringify({
  version: 1,
  author: '',
  editor: 'wokwi',
  parts: [{ id: 'uno', type: 'wokwi-arduino-uno', left: 0, top: 0 }, { id: 'led1', type: 'wokwi-led', left: 300, top: 0 }],
  connections: [['uno:13', 'led1:A', 'green']],
}, null, 2)
const project = makeProject()
const projectUrl = `/api/projects/${project.id}`
const diagramUrl = `${projectUrl}/diagram`
const codeUrl = `${projectUrl}/code`

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function open(tab: 'Wiring' | 'Code', initial = project) {
  const api = mockApi()
  api.on('GET', projectUrl, json(initial))
  api.on('GET', '/api/components', json({ components: [] }))
  api.on('GET', '/api/categories', json({ categories: [] }))
  renderWithProviders(<ProjectPage projectId={project.id} />)
  await screen.findByRole('heading', { level: 1, name: project.title })
  await userEvent.click(screen.getByRole('tab', { name: tab }))
  return api
}

function diagramBox() {
  return screen.getByRole('textbox', { name: 'diagram.json' })
}

function type(box: HTMLElement, text: string) {
  // Typing braces through userEvent needs escaping, and these tests are about the result.
  fireEvent.change(box, { target: { value: text } })
}

function stubDownloads() {
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:tinkerbin-test')
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }))
  const downloads: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download)
  })
  return { createObjectURL, downloads }
}

function stubClipboard() {
  const writeText = vi.fn(async (_text: string) => undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  return writeText
}

test('a project with no diagram offers an empty one, and saving sends the text as typed', async () => {
  const api = await open('Wiring')
  expect(screen.getByText('No wiring diagram yet')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save wiring' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Copy' })).toBeDisabled()

  await userEvent.click(screen.getByRole('button', { name: 'Start from an empty diagram' }))
  const text = (diagramBox() as HTMLTextAreaElement).value
  expect(JSON.parse(text)).toEqual({ version: 1, author: '', editor: 'wokwi', parts: [], connections: [] })
  expect(await screen.findByRole('img', { name: 'Wiring diagram with 0 parts and 0 wires' })).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: /^Wiring.*unsaved changes/ })).toBeInTheDocument()

  api.on('PUT', diagramUrl, json(makeProject({ diagram: text, version: 4 })))
  await userEvent.click(screen.getByRole('button', { name: 'Save wiring' }))
  expect(await screen.findByText('Wiring saved')).toBeInTheDocument()
  expect(api.calls('PUT', diagramUrl)[0].body).toEqual({ diagram: text, from_ai_draft: false, version: 3 })
  expect(screen.getByRole('tab', { name: 'Wiring' })).toBeInTheDocument()
})

test('shows the saved diagram with its parts, wires and JSON', async () => {
  await open('Wiring', makeProject({ diagram: savedDiagram }))
  expect(await screen.findByRole('img', { name: 'Wiring diagram with 2 parts and 1 wire' })).toBeInTheDocument()
  expect(screen.getByRole('listitem')).toHaveTextContent('uno:13 →to led1:A')
  expect(diagramBox()).toHaveValue(savedDiagram)
  expect(screen.queryByText(/AI-generated/)).not.toBeInTheDocument()
})

test('points at a JSON syntax error by line and column and will not save it', async () => {
  const api = await open('Wiring', makeProject({ diagram: savedDiagram }))
  type(diagramBox(), '{\n  "version": 1,\n  "parts": [,]\n}')
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('The JSON has an error on line 3, column 13.')
  expect(alert).toHaveTextContent('Expected a value')
  expect(diagramBox()).toBeInvalid()
  expect(screen.getByRole('button', { name: 'Save wiring' })).toBeDisabled()
  expect(screen.queryByRole('img')).not.toBeInTheDocument()
  expect(api.calls('PUT', diagramUrl)).toHaveLength(0)

  await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
  expect(diagramBox()).toHaveValue(savedDiagram)
  expect(await screen.findByRole('img', { name: 'Wiring diagram with 2 parts and 1 wire' })).toBeInTheDocument()
})

test('lists the problems the server finds and keeps the text', async () => {
  const api = await open('Wiring', makeProject({ diagram: savedDiagram }))
  const edited = '{"version": 2, "parts": [], "connections": [["uno:13", "ghost:A", "red"]]}'
  type(diagramBox(), edited)
  api.on('PUT', diagramUrl, apiError(422, 'invalid_diagram', 'The diagram is not valid', {
    details: { problems: [
      { path: 'version', message: 'must be 1' },
      { path: 'connections[0][1]', message: 'refers to a part that is not in the diagram: ghost' },
    ] },
  }))
  await userEvent.click(screen.getByRole('button', { name: 'Save wiring' }))

  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('The diagram is not valid')
  expect(alert).toHaveTextContent('version: must be 1')
  expect(alert).toHaveTextContent('connections[0][1]: refers to a part that is not in the diagram: ghost')
  expect(diagramBox()).toHaveValue(edited)
  expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
})

test('clearing the text and saving removes the diagram', async () => {
  const api = await open('Wiring', makeProject({ diagram: savedDiagram, wiring_from_ai_draft: true }))
  expect(screen.getByText(/AI-generated wiring/).closest('p')).toHaveTextContent('AI-generated wiring. Check voltage, polarity and current limits before powering anything.')
  type(diagramBox(), '')
  expect(screen.getByText('Unsaved changes. Saving will remove the diagram.')).toBeInTheDocument()
  api.on('PUT', diagramUrl, json(makeProject({ diagram: null, version: 4 })))
  await userEvent.click(screen.getByRole('button', { name: 'Save wiring' }))
  await waitFor(() => expect(api.calls('PUT', diagramUrl)).toHaveLength(1))
  expect(api.calls('PUT', diagramUrl)[0].body).toEqual({ diagram: null, from_ai_draft: false, version: 3 })
  expect(await screen.findByText('No wiring diagram yet')).toBeInTheDocument()
})

test('copies and downloads the diagram that is in the editor', async () => {
  const writeText = stubClipboard()
  const { createObjectURL, downloads } = stubDownloads()
  await open('Wiring', makeProject({ diagram: savedDiagram }))

  await userEvent.click(screen.getByRole('button', { name: 'Copy' }))
  expect(await screen.findByText('Copied diagram.json')).toBeInTheDocument()
  expect(writeText).toHaveBeenCalledWith(savedDiagram)

  await userEvent.click(screen.getByRole('button', { name: 'Download diagram.json' }))
  expect(downloads).toEqual(['diagram.json'])
  const blob = createObjectURL.mock.calls[0][0]
  expect(blob.type).toBe('application/json')
  expect(await blob.text()).toBe(savedDiagram)
})

test('says when copying is refused', async () => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => { throw new Error('denied') }) } })
  await open('Wiring', makeProject({ diagram: savedDiagram }))
  await userEvent.click(screen.getByRole('button', { name: 'Copy' }))
  expect(await screen.findByText('Could not copy. Select the text and copy it by hand.')).toBeInTheDocument()
})

test('a diagram changed in another tab is not overwritten, and the typed text stays', async () => {
  const api = await open('Wiring', makeProject({ diagram: savedDiagram }))
  const edited = savedDiagram.replace('green', 'blue')
  type(diagramBox(), edited)
  api.on('PUT', diagramUrl, apiError(409, 'project_changed', 'This project was changed somewhere else'))
  await userEvent.click(screen.getByRole('button', { name: 'Save wiring' }))

  expect(await screen.findByText('This project was changed in another tab or window.')).toBeInTheDocument()
  expect(diagramBox()).toHaveValue(edited)

  const newer = savedDiagram.replace('green', 'red')
  api.on('GET', projectUrl, json(makeProject({ diagram: newer, version: 9 })))
  await userEvent.click(screen.getByRole('button', { name: 'Load latest version' }))
  await waitFor(() => expect(screen.queryByText('This project was changed in another tab or window.')).not.toBeInTheDocument())
  // Still the user's text, now knowingly on top of the newer version.
  expect(diagramBox()).toHaveValue(edited)
  api.on('PUT', diagramUrl, json(makeProject({ diagram: edited, version: 10 })))
  await userEvent.click(screen.getByRole('button', { name: 'Save wiring' }))
  await waitFor(() => expect(api.calls('PUT', diagramUrl)).toHaveLength(2))
  expect(api.calls('PUT', diagramUrl)[1].body).toMatchObject({ version: 9, diagram: edited })
})

test('edits and saves the code file with its filename', async () => {
  const api = await open('Code')
  const code = screen.getByRole('textbox', { name: 'Code' })
  const filename = screen.getByRole('textbox', { name: 'Filename' })
  expect(filename).toHaveValue('sketch.ino')
  expect(screen.getByRole('button', { name: 'Save code' })).toBeDisabled()

  type(code, 'void setup() {}\nvoid loop() {}\n')
  type(filename, 'parking.ino')
  expect(screen.getByRole('tab', { name: /^Code.*unsaved changes/ })).toBeInTheDocument()
  api.on('PUT', codeUrl, json(makeProject({ code: 'void setup() {}\nvoid loop() {}\n', code_filename: 'parking.ino', version: 4 })))
  await userEvent.click(screen.getByRole('button', { name: 'Save code' }))

  expect(await screen.findByText('Code saved')).toBeInTheDocument()
  expect(api.calls('PUT', codeUrl)[0].body).toEqual({
    filename: 'parking.ino', code: 'void setup() {}\nvoid loop() {}\n', from_ai_draft: false, version: 3,
  })
  expect(screen.getByRole('tab', { name: 'Code' })).toBeInTheDocument()
})

test('refuses an unsafe filename before sending it, and shows the server reason for refused code', async () => {
  const api = await open('Code', makeProject({ code: 'int x;' }))
  const filename = screen.getByRole('textbox', { name: 'Filename' })
  type(filename, '../etc/passwd')
  expect(filename).toBeInvalid()
  expect(screen.getByText(/Use 1 to 64 letters, digits, dots, dashes or underscores/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save code' })).toBeDisabled()

  type(filename, 'main.cpp')
  api.on('PUT', codeUrl, apiError(422, 'validation_failed', 'Some fields are not valid', { fields: { code: 'must be at most 200 KiB' } }))
  await userEvent.click(screen.getByRole('button', { name: 'Save code' }))
  expect(await screen.findByText('Code must be at most 200 KiB')).toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('Some fields are not valid')
})

test('copies and downloads the code under its filename, and discards changes', async () => {
  const writeText = stubClipboard()
  const { createObjectURL, downloads } = stubDownloads()
  await open('Code', makeProject({ code: 'int saved;', code_filename: 'main.cpp', code_from_ai_draft: true }))
  expect(screen.getByText(/AI-generated code/)).toBeInTheDocument()

  const code = screen.getByRole('textbox', { name: 'Code' })
  type(code, 'int edited;')
  await userEvent.click(screen.getByRole('button', { name: 'Copy' }))
  expect(writeText).toHaveBeenCalledWith('int edited;')
  await userEvent.click(screen.getByRole('button', { name: 'Download main.cpp' }))
  expect(downloads).toEqual(['main.cpp'])
  expect(await createObjectURL.mock.calls[0][0].text()).toBe('int edited;')

  await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
  expect(code).toHaveValue('int saved;')
  expect(screen.getByRole('button', { name: 'Save code' })).toBeDisabled()
})

test('code changed in another tab is not overwritten, and the typed code stays', async () => {
  const api = await open('Code', makeProject({ code: 'int saved;' }))
  type(screen.getByRole('textbox', { name: 'Code' }), 'int mine;')
  api.on('PUT', codeUrl, apiError(409, 'project_changed', 'This project was changed somewhere else'))
  await userEvent.click(screen.getByRole('button', { name: 'Save code' }))
  expect(await screen.findByText('This project was changed in another tab or window.')).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Code' })).toHaveValue('int mine;')
  expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
})

test('warns before the tab closes while wiring or code is unsaved, and not after discarding', async () => {
  await open('Code', makeProject({ code: 'int saved;' }))
  const closing = () => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  expect(closing()).toBe(false)

  type(screen.getByRole('textbox', { name: 'Code' }), 'int mine;')
  expect(closing()).toBe(true)
  await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
  expect(closing()).toBe(false)

  await userEvent.click(screen.getByRole('tab', { name: 'Wiring' }))
  await userEvent.click(screen.getByRole('button', { name: 'Start from an empty diagram' }))
  expect(closing()).toBe(true)
  // The draft survives a look at another tab.
  await userEvent.click(screen.getByRole('tab', { name: 'Parts' }))
  await userEvent.click(screen.getByRole('tab', { name: /^Wiring/ }))
  expect((diagramBox() as HTMLTextAreaElement).value).toContain('"connections": []')
})
