import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { focusManager } from '@tanstack/react-query'
import { afterEach, expect, test, vi } from 'vitest'
import type { Project } from '@/api/types'
import { apiError, json, mockApi } from '@/test/mockApi'
import { makeProject } from '@/test/fixtures'
import { renderWithProviders } from '@/test/renderWithProviders'
import { ProjectPage } from './ProjectPage'

// What happens when this tab regains focus after another tab saved a newer version (4) of the
// project. React Query refetches on focus, so this screen learns of it before anything is saved.

function codeFile(content: string): Project['files'] {
  return [{ path: 'sketch.ino', content, is_main: true }]
}

const savedDiagram = '{"version": 1, "parts": [], "connections": []}'
const original = makeProject({ files: codeFile('int saved;'), diagram: savedDiagram, notes: 'saved notes', version: 3 })
const projectUrl = `/api/projects/${original.id}`
const warning = 'This project was changed in another tab or window.'

afterEach(() => {
  focusManager.setFocused(undefined)
  vi.unstubAllGlobals()
})

async function open() {
  const api = mockApi()
  api.on('GET', projectUrl, json(original))
  api.on('GET', '/api/components', json({ components: [] }))
  api.on('GET', '/api/categories', json({ categories: [] }))
  renderWithProviders(<ProjectPage projectId={original.id} />)
  await screen.findByRole('heading', { level: 1, name: original.title })
  return api
}

function returnToThisTab() {
  focusManager.setFocused(false)
  focusManager.setFocused(true)
}

async function editCode(value: string) {
  fireEvent.change(await screen.findByRole('textbox', { name: 'Code in sketch.ino' }), { target: { value } })
}

function edit(name: string, value: string) {
  fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } })
}

test.each([
  { tab: 'Code', box: 'Code in sketch.ino', save: 'Save code', url: `${projectUrl}/code`, draft: 'int mine;', newer: { files: codeFile('int newer;') } },
  { tab: 'Wiring', box: 'diagram.json', save: 'Save wiring', url: `${projectUrl}/diagram`, draft: `${savedDiagram} `, newer: { diagram: `${savedDiagram}\n` } },
  { tab: 'Notes', box: 'Notes', save: 'Save notes', url: projectUrl, draft: 'my notes', newer: { notes: 'newer notes' } },
] satisfies { tab: string; box: string; save: string; url: string; draft: string; newer: Partial<Project> }[])(
  'warns about newer $tab from another tab and does not save over it',
  async ({ tab, box, save, url, draft, newer }) => {
    const api = await open()
    await userEvent.click(screen.getByRole('tab', { name: tab }))
    fireEvent.change(await screen.findByRole('textbox', { name: box }), { target: { value: draft } })
    expect(screen.queryByText(warning)).not.toBeInTheDocument()

    api.on('GET', projectUrl, json(makeProject({ ...original, ...newer, version: 4 })))
    returnToThisTab()
    expect(await screen.findByText(warning)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: box })).toHaveValue(draft)

    // Saving anyway still names the version the draft was based on, so the server refuses it.
    api.on('PUT', url, apiError(409, 'project_changed', 'This project was changed somewhere else'))
    await userEvent.click(screen.getByRole('button', { name: save }))
    await waitFor(() => expect(api.calls('PUT', url)).toHaveLength(1))
    expect(api.calls('PUT', url)[0].body).toMatchObject({ version: 3 })

    // Loading the latest version is the point where the user takes on the newer one.
    await userEvent.click(screen.getByRole('button', { name: 'Load latest version' }))
    await waitFor(() => expect(screen.queryByText(warning)).not.toBeInTheDocument())
    expect(screen.getByRole('textbox', { name: box })).toHaveValue(draft)
    api.on('PUT', url, json(makeProject({ ...original, version: 5 })))
    await userEvent.click(screen.getByRole('button', { name: save }))
    await waitFor(() => expect(api.calls('PUT', url)).toHaveLength(2))
    expect(api.calls('PUT', url)[1].body).toMatchObject({ version: 4 })
  },
)

test('warns while the details form is open', async () => {
  const api = await open()
  await userEvent.click(screen.getByRole('button', { name: 'Edit details' }))
  edit('Title', 'My title')
  api.on('GET', projectUrl, json(makeProject({ ...original, title: 'Newer title', version: 4 })))
  returnToThisTab()
  expect(await screen.findByText(warning)).toBeInTheDocument()
  api.on('PUT', projectUrl, apiError(409, 'project_changed', 'This project was changed somewhere else'))
  await userEvent.click(screen.getByRole('button', { name: 'Save details' }))
  await waitFor(() => expect(api.calls('PUT', projectUrl)).toHaveLength(1))
  expect(api.calls('PUT', projectUrl)[0].body).toMatchObject({ title: 'My title', version: 3 })
})

test('with nothing unsaved, a newer version just appears', async () => {
  const api = await open()
  await userEvent.click(screen.getByRole('tab', { name: 'Code' }))
  api.on('GET', projectUrl, json(makeProject({ ...original, files: codeFile('int newer;'), version: 4 })))
  returnToThisTab()
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Code in sketch.ino' })).toHaveValue('int newer;'))
  expect(screen.queryByText(warning)).not.toBeInTheDocument()

  await editCode('int mine;')
  api.on('PUT', `${projectUrl}/code`, json(makeProject({ ...original, files: codeFile('int mine;'), version: 5 })))
  await userEvent.click(screen.getByRole('button', { name: 'Save code' }))
  await waitFor(() => expect(api.calls('PUT', `${projectUrl}/code`)).toHaveLength(1))
  expect(api.calls('PUT', `${projectUrl}/code`)[0].body).toMatchObject({ version: 4 })
})

test('saving one section here does not warn about a draft in another', async () => {
  const api = await open()
  await userEvent.click(screen.getByRole('tab', { name: 'Code' }))
  await editCode('int mine;')
  await userEvent.click(screen.getByRole('tab', { name: 'Notes' }))
  edit('Notes', 'my notes')
  api.on('PUT', projectUrl, json(makeProject({ ...original, notes: 'my notes', version: 4 })))
  await userEvent.click(screen.getByRole('button', { name: 'Save notes' }))
  await waitFor(() => expect(screen.getByRole('tab', { name: 'Notes' })).toBeInTheDocument())
  expect(screen.queryByText(warning)).not.toBeInTheDocument()

  await userEvent.click(screen.getByRole('tab', { name: /^Code/ }))
  api.on('PUT', `${projectUrl}/code`, json(makeProject({ ...original, files: codeFile('int mine;'), version: 5 })))
  await userEvent.click(screen.getByRole('button', { name: 'Save code' }))
  await waitFor(() => expect(api.calls('PUT', `${projectUrl}/code`)).toHaveLength(1))
  expect(api.calls('PUT', `${projectUrl}/code`)[0].body).toMatchObject({ version: 4 })
})

test('a failed refresh keeps the unsaved text on screen', async () => {
  const api = await open()
  await userEvent.click(screen.getByRole('tab', { name: 'Code' }))
  await editCode('int mine;')
  api.on('GET', projectUrl, apiError(500, 'internal', 'An unexpected error occurred'))
  returnToThisTab()
  await waitFor(() => expect(api.calls('GET', projectUrl)).toHaveLength(2))
  // Give the failed response time to reach the screen.
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(screen.getByRole('textbox', { name: 'Code in sketch.ino' })).toHaveValue('int mine;')
})

test('keeps the warning when the latest version cannot be loaded', async () => {
  const api = await open()
  await userEvent.click(screen.getByRole('tab', { name: 'Code' }))
  await editCode('int mine;')
  api.on('GET', projectUrl, json(makeProject({ ...original, files: codeFile('int newer;'), version: 4 })))
  returnToThisTab()
  await screen.findByText(warning)
  api.on('GET', projectUrl, apiError(500, 'internal', 'An unexpected error occurred'))
  await userEvent.click(screen.getByRole('button', { name: 'Load latest version' }))
  expect(await screen.findByText('Could not load the latest version. Try again.')).toBeInTheDocument()
  expect(screen.getByText(warning)).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Code in sketch.ino' })).toHaveValue('int mine;')
})
