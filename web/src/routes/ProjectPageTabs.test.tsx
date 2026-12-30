import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { createAppRouter } from '@/router'
import { makeProject } from '@/test/fixtures'
import { json, mockApi } from '@/test/mockApi'

const emptyProject = makeProject()
const projectPath = `/projects/${emptyProject.id}`

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function openProject(address: string, project = emptyProject) {
  const api = mockApi()
  api.on('GET', `/api/projects/${project.id}`, json(project))
  api.on('GET', '/api/projects', json({ projects: [] }))
  api.on('GET', '/api/components', json({ components: [] }))
  api.on('GET', '/api/categories', json({ categories: [] }))
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/projects', address] }))
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>)
  await screen.findByRole('heading', { level: 1, name: project.title })
  return router
}

function tab(name: RegExp) {
  return screen.getByRole('tab', { name })
}

test.each([
  { address: projectPath, selected: /^Parts/ },
  { address: `${projectPath}?tab=code`, selected: /^Code/ },
  { address: `${projectPath}?tab=notes`, selected: /^Notes/ },
  { address: `${projectPath}?tab=nonsense`, selected: /^Parts/ },
])('opens $address on the tab it names', async ({ address, selected }) => {
  await openProject(address)
  expect(tab(selected)).toHaveAttribute('aria-selected', 'true')
})

test('keeps the chosen tab in the address, without adding a step to the history', async () => {
  const router = await openProject(projectPath)

  await userEvent.click(tab(/^Code/))
  await waitFor(() => expect(router.state.location.search).toEqual({ tab: 'code' }))
  expect(tab(/^Code/)).toHaveAttribute('aria-selected', 'true')

  await userEvent.click(tab(/^Parts/))
  await waitFor(() => expect(router.state.location.searchStr).toBe(''))

  router.history.back()
  await waitFor(() => expect(router.state.location.pathname).toBe('/projects'))
})

test('switches tabs without asking about unsaved changes, and still asks when leaving', async () => {
  const router = await openProject(`${projectPath}?tab=notes`)

  await userEvent.type(screen.getByRole('textbox'), 'Check the motor driver')
  await userEvent.click(tab(/^Code/))
  await waitFor(() => expect(tab(/^Code/)).toHaveAttribute('aria-selected', 'true'))
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

  await userEvent.click(screen.getByRole('link', { name: 'Projects' }))
  const question = await screen.findByRole('alertdialog', { name: 'Leave without saving?' })
  await userEvent.click(within(question).getByRole('button', { name: 'Stay here' }))
  expect(router.state.location.pathname).toBe(projectPath)

  await userEvent.click(screen.getByRole('link', { name: 'Projects' }))
  await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave without saving' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/projects'))
})

test('labels each tab with what it holds, counting unsaved edits', async () => {
  await openProject(`${projectPath}?tab=notes`, makeProject({
    diagram: '{"parts":[{"id":"a","type":"x"},{"id":"b","type":"x"}],"connections":[["a:1","b:1","red",[]]]}',
    files: [
      { path: 'blink.ino', content: '', is_main: true },
      { path: 'config.h', content: '', is_main: false },
    ],
  }))
  expect(tab(/^Parts/)).toHaveAccessibleDescription('2 parts')
  expect(tab(/^Wiring/)).toHaveAccessibleDescription('1 wire')
  expect(tab(/^Code/)).toHaveAccessibleDescription('2 files')
  expect(tab(/^Notes/)).toHaveAccessibleDescription('Empty')

  await userEvent.type(screen.getByRole('textbox'), 'Check the fuse')
  expect(tab(/^Notes/)).toHaveAccessibleDescription('3 words')
})

test('says when the wiring cannot be read', async () => {
  await openProject(projectPath, makeProject({ diagram: '{"parts":' }))
  expect(tab(/^Wiring/)).toHaveAccessibleDescription('Has error')
})
