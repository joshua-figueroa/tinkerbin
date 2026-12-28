import type { ReactElement } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { render } from '@testing-library/react'

/**
 * Renders a page the way the app does: inside a fresh query client (retries off, so a rejected
 * request fails at once) and a memory-history router. The element under test is the index route;
 * the other routes are stubs so that links and navigation have somewhere to go.
 *
 * The router loads asynchronously, so query the result with `findBy…` first.
 */
export function renderWithProviders(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const rootRoute = createRootRoute({ component: Outlet })
  const pageUnderTestRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: () => ui })
  const componentsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/components',
    component: () => <p>Components list stub</p>,
  })
  const newComponentRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/components/new',
    component: () => <p>New component stub</p>,
  })
  const editComponentRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/components/$componentId',
    component: () => <p>Edit component stub</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([pageUnderTestRoute, componentsRoute, newComponentRoute, editComponentRoute]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return render(
    <QueryClientProvider client={queryClient}>
      {/* The test router has its own route tree, so it is not the app's registered router type. */}
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  )
}
