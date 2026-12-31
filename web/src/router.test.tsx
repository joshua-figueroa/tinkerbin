import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createAppRouter } from './router'

it('marks Ideas and Components active on their routes and keeps Add component out of the header', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ available: false, missing_setting: 'provider' }))))
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/ideas'] }))
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>)
  expect(await screen.findByRole('heading', { name: 'Ideas' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Ideas' })).toHaveAttribute('aria-current', 'page')
  expect(screen.queryByRole('link', { name: 'Add component' })).not.toBeInTheDocument()
  await router.navigate({ to: '/components/new' })
  expect(await screen.findByRole('heading', { name: /add component/i })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Components' })).toHaveAttribute('aria-current', 'page')
  expect(screen.queryByRole('link', { name: 'Add component' })).not.toBeInTheDocument()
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

it('keeps the open drawer in the address, the one for no location included', async () => {
  window.localStorage.setItem('tinkerbin-component-view', 'drawers')
  const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(
    url.startsWith('/api/components?')
      ? {
          components: [],
          total_kinds: 1,
          total_pieces: 1,
          kinds_by_category: { sensor: 1 },
          kinds_by_place: [{ location: 'Main Bin', kinds: 1 }, { location: '', kinds: 1 }],
        }
      : { categories: ['sensor'], drawings: [] },
  )))
  vi.stubGlobal('fetch', fetchMock)
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/components?place=Main%20Bin&page=2'] }))
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>)
  expect(await screen.findByRole('radio', { name: 'Main Bin, 1 kind' })).toBeChecked()

  fireEvent.click(screen.getByRole('radio', { name: 'No location, 1 kind' }))
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ place: '' }))
  await vi.waitFor(() => expect(fetchMock.mock.calls.some(([url]) => /[?&]place=&/.test(url))).toBe(true))
  expect(screen.getByRole('radio', { name: 'No location, 1 kind' })).toBeChecked()
  window.localStorage.clear()
})

it('goes back to the page of the components list that was left', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
    url.startsWith('/api/components?')
      ? { components: [], total_kinds: 30, total_pieces: 30, kinds_by_category: { sensor: 30 }, kinds_by_place: [] }
      : { categories: ['sensor'], drawings: [] },
  ))))
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/components?category=sensor&page=2'] }))
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>)
  expect(await screen.findByRole('heading', { name: 'Components' })).toBeInTheDocument()
  await router.navigate({ to: '/components/new' })
  expect(await screen.findByRole('link', { name: 'Back to components' })).toHaveAttribute('href', '/components?category=sensor&page=2')
  // The main navigation still starts the list afresh.
  expect(screen.getByRole('link', { name: 'Components' })).toHaveAttribute('href', '/components')
})

it('switches between the light and dark themes from the header and remembers the choice', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ projects: [] }))))
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/projects'] }))
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>)
  try {
    fireEvent.click(await screen.findByRole('button', { name: 'Switch to dark theme' }))
    expect(document.documentElement).toHaveClass('dark')
    expect(window.localStorage.getItem('tinkerbin-theme')).toBe('dark')
    fireEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }))
    expect(document.documentElement).not.toHaveClass('dark')
    expect(window.localStorage.getItem('tinkerbin-theme')).toBe('light')
  } finally {
    window.localStorage.clear()
    document.documentElement.classList.remove('dark')
  }
})
