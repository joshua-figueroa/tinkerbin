import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createAppRouter } from './router'

it('marks Ideas and Components active on their routes and keeps the header action on inventory routes', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ available: false, missing_setting: 'TINKERBIN_IDEAS_PROVIDER' }))))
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
