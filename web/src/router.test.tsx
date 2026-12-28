import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createAppRouter } from './router'

it('marks Ideas and Components active on their routes and keeps the header action on inventory routes', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ available: false, missing_setting: 'provider' }))))
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/ideas'] }))
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>)
  expect(await screen.findByRole('heading', { name: 'Project ideas' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Ideas' })).toHaveAttribute('aria-current', 'page')
  expect(screen.queryByRole('link', { name: 'Add component' })).not.toBeInTheDocument()
  await router.navigate({ to: '/components/new' })
  expect(await screen.findByRole('heading', { name: /add component/i })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Components' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByRole('link', { name: 'Add component' })).toBeInTheDocument()
})

it('marks Projects active on the list and on a project', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
    url === '/api/projects' ? { projects: [] } : { error: { code: 'not_found', message: 'Project not found' } },
  ), { status: url === '/api/projects' ? 200 : 404 })))
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/projects'] }))
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>)
  expect(await screen.findByRole('heading', { name: 'Projects' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByRole('link', { name: 'Ideas' })).not.toHaveAttribute('aria-current')
  await router.navigate({ to: '/projects/$projectId', params: { projectId: 'missing' } })
  expect(await screen.findByText('Project not found')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute('aria-current', 'page')
})

it('opens Settings from the main navigation', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'internal', message: 'Broken' } }), { status: 500 })))
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/settings'] }))
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>)
  expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page')
})
