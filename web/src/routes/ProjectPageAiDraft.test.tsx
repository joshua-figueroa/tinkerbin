import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import type { AIDraft, Project } from '@/api/types'
import { apiError, json, mockApi } from '@/test/mockApi'
import { makeProject } from '@/test/fixtures'
import { renderWithProviders } from '@/test/renderWithProviders'
import { ProjectPage } from './ProjectPage'

const diagram = '{"version":1,"author":"Tinkerbin AI draft","editor":"tinkerbin","parts":[{"id":"uno","type":"wokwi-arduino-uno","top":0,"left":0}],"connections":[]}'
const draft: AIDraft = {
  diagram,
  files: [
    { path: 'rover.ino', content: '#include "src/motor.h"\nvoid loop() {}' },
    { path: 'src/motor.h', content: 'void drive();' },
  ],
  main_path: 'rover.ino',
  warnings: [],
  version: 3,
}
const withThreeFiles = makeProject({
  files: [
    { path: 'old.ino', content: 'int old;', is_main: true },
    { path: 'a.h', content: '', is_main: false },
    { path: 'b.h', content: '', is_main: false },
  ],
})
const projectUrl = `/api/projects/${withThreeFiles.id}`

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function openDraft(initial: Project) {
  const api = mockApi()
  api.on('GET', projectUrl, json(initial))
  api.on('GET', '/api/components', json({ components: [] }))
  api.on('GET', '/api/categories', json({ categories: [] }))
  api.on('GET', `${projectUrl}/draft-preview`, json({ available: true, provider: 'anthropic', project: { title: initial.title, description: '', difficulty: '', parts: [] } }))
  api.on('POST', `${projectUrl}/draft`, json(draft))
  renderWithProviders(<ProjectPage projectId={initial.id} />)
  await screen.findByRole('heading', { level: 1, name: initial.title })
  await userEvent.click(screen.getByRole('button', { name: 'AI wiring and code draft' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Draft wiring and code' }))
  await screen.findByRole('button', { name: 'Use code' })
  return api
}

test('shows every file of the draft and how many files it replaces', async () => {
  await openDraft(withThreeFiles)
  const code = screen.getByRole('region', { name: 'Code' })
  expect(within(code).getByText('Replaces the 3 files in this project.')).toBeInTheDocument()
  expect(within(code).getAllByRole('heading', { level: 4 }).map((heading) => heading.textContent)).toEqual(['rover.inomain', 'src/motor.h'])
  expect(within(code).getByText(/#include "src\/motor\.h"/)).toBeInTheDocument()
  expect(within(code).getByText('void drive();')).toBeInTheDocument()
})

test('says so when the project has no code to replace', async () => {
  await openDraft(makeProject())
  expect(within(screen.getByRole('region', { name: 'Code' })).getByText('This project has no code yet.')).toBeInTheDocument()
})

test('using the code saves every file as an AI draft, after asking about the files it replaces', async () => {
  const api = await openDraft(withThreeFiles)
  const saved = makeProject({ version: 4, code_from_ai_draft: true, files: draft.files.map((file) => ({ ...file, is_main: file.path === 'rover.ino' })) })
  api.on('PUT', `${projectUrl}/code`, json(saved))
  await userEvent.click(screen.getByRole('button', { name: 'Use code' }))
  expect(api.calls('PUT', `${projectUrl}/code`)).toHaveLength(0)
  await userEvent.click(within(await screen.findByRole('alertdialog', { name: 'Replace the current code?' })).getByRole('button', { name: 'Replace with the draft' }))

  await waitFor(() => expect(api.calls('PUT', `${projectUrl}/code`)).toHaveLength(1))
  expect(api.calls('PUT', `${projectUrl}/code`)[0].body).toEqual({ files: draft.files, main_path: 'rover.ino', from_ai_draft: true, version: 3 })

  await userEvent.click(await screen.findByRole('tab', { name: 'Code' }))
  expect(await screen.findByRole('textbox', { name: 'Code in rover.ino' })).toHaveValue(draft.files[0].content)
  expect(screen.getByText(/AI-generated code/)).toBeInTheDocument()
})

test('when the wiring saves and the code does not, the files wait unsaved in the Code tab', async () => {
  const api = await openDraft(makeProject())
  api.on('PUT', `${projectUrl}/diagram`, json(makeProject({ version: 4, diagram, wiring_from_ai_draft: true })))
  api.on('PUT', `${projectUrl}/code`, apiError(500, 'internal_error', 'Something went wrong'))
  await userEvent.click(screen.getByRole('button', { name: 'Use both' }))

  expect(await screen.findByText(/Wiring was saved\. The code is still unsaved in the Code tab\./)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  await userEvent.click(screen.getByRole('tab', { name: /^Code.*unsaved changes/ }))
  expect(await screen.findByRole('textbox', { name: 'Code in rover.ino' })).toHaveValue(draft.files[0].content)
  const rows = within(screen.getByRole('tree', { name: 'Files' })).getAllByRole('treeitem').map((item) => item.getAttribute('aria-label'))
  expect(rows).toEqual(['src, folder', 'motor.h, unsaved changes', 'rover.ino, main file, unsaved changes'])
  expect(screen.getByText(/AI-generated code/)).toBeInTheDocument()
})
