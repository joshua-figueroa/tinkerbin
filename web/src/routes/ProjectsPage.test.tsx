import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { apiError, json, mockApi } from '@/test/mockApi'
import { makeProject } from '@/test/fixtures'
import { renderWithProviders } from '@/test/renderWithProviders'
import { ProjectsPage } from './ProjectsPage'

const summary = {
  id: '22222222-2222-4222-8222-222222222222',
  title: 'Parking sensor',
  difficulty: 'beginner',
  status: 'building',
  part_count: 2,
  holds_parts: true,
  updated_at: '2026-12-20T10:00:00Z',
}

test('shows a loading state, then the projects with status, parts and held stock', async () => {
  const api = mockApi()
  let finishLoading: (response: Response) => void = () => undefined
  api.on('GET', '/api/projects', () => new Promise<Response>((resolve) => { finishLoading = resolve }))
  renderWithProviders(<ProjectsPage />)
  expect(await screen.findByText('Loading projects…')).toBeInTheDocument()

  finishLoading(json({ projects: [summary, { ...summary, id: 'other', title: 'Desk lamp', status: 'planned', difficulty: '', part_count: 1, holds_parts: false }] }))
  const link = await screen.findByRole('link', { name: 'Parking sensor' })
  expect(link).toHaveAttribute('href', `/projects/${summary.id}`)
  const row = link.closest('li')
  expect(row).toHaveTextContent('Building')
  expect(row).toHaveTextContent('Beginner')
  expect(row).toHaveTextContent('2 parts')
  expect(row).toHaveTextContent('Holding parts')
  const other = screen.getByRole('link', { name: 'Desk lamp' }).closest('li')
  expect(other).toHaveTextContent('1 part')
  expect(other).not.toHaveTextContent('1 parts')
  expect(other).not.toHaveTextContent('Holding parts')
})

test('explains how to start when there are no projects', async () => {
  const api = mockApi()
  api.on('GET', '/api/projects', json({ projects: [] }))
  renderWithProviders(<ProjectsPage />)
  expect(await screen.findByText('No projects yet')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Browse ideas' })).toHaveAttribute('href', '/ideas')
})

test('offers a retry when the list fails to load', async () => {
  const api = mockApi()
  api.on('GET', '/api/projects', apiError(500, 'internal', 'An unexpected error occurred'))
  renderWithProviders(<ProjectsPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load projects')
  api.on('GET', '/api/projects', json({ projects: [summary] }))
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('link', { name: 'Parking sensor' })).toBeInTheDocument()
})

test('starts a blank project and opens it', async () => {
  const api = mockApi()
  api.on('GET', '/api/projects', json({ projects: [] }))
  api.on('POST', '/api/projects', json(makeProject({ id: 'new-project', title: 'Desk lamp', parts: [] }), 201))
  renderWithProviders(<ProjectsPage />)
  const button = await screen.findByRole('button', { name: 'Start blank project' })
  expect(button).toBeDisabled()
  await userEvent.type(screen.getByLabelText('New project title'), '  Desk lamp ')
  await userEvent.click(button)
  expect(await screen.findByText('Project stub new-project')).toBeInTheDocument()
  expect(api.calls('POST', '/api/projects')[0]?.body).toEqual({ title: 'Desk lamp' })
})

test('shows why a blank project could not be created', async () => {
  const api = mockApi()
  api.on('GET', '/api/projects', json({ projects: [] }))
  api.on('POST', '/api/projects', apiError(422, 'validation_failed', 'Project data is invalid', { fields: { title: 'must be between 1 and 80 characters' } }))
  renderWithProviders(<ProjectsPage />)
  await userEvent.type(await screen.findByLabelText('New project title'), 'x')
  await userEvent.click(screen.getByRole('button', { name: 'Start blank project' }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('must be between 1 and 80 characters'))
})
