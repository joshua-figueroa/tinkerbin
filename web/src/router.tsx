import { createRootRoute, createRoute, createRouter, Link, Outlet, redirect, useNavigate } from '@tanstack/react-router'
import type { SearchSchemaInput } from '@tanstack/react-router'
import { useCallback } from 'react'
import { isCategory } from './api/types'
import type { Category } from './api/types'
import { ComponentListPage } from './routes/ComponentListPage'
import { EditComponentPage } from './routes/EditComponentPage'
import { NewComponentPage } from './routes/NewComponentPage'

function RootLayout() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center px-4 py-4">
          <Link className="text-lg font-semibold tracking-tight" to="/components">Tinkerbin</Link>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">
        <Outlet />
      </main>
    </div>
  )
}

const rootRoute = createRootRoute({ component: RootLayout })

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/components' })
  },
})

const componentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/components',
  validateSearch: (search: { q?: string; category?: Category } & SearchSchemaInput) => ({
    q: typeof search.q === 'string' ? search.q : '',
    category: isCategory(search.category) ? search.category : undefined,
  }),
  component: function InventoryListRoute() {
    const search = componentsRoute.useSearch()
    const navigate = useNavigate({ from: '/components' })
    const onSearchChange = useCallback((q: string) => {
      void navigate({ search: (current) => ({ ...current, q }) })
    }, [navigate])
    const onCategoryChange = useCallback((category: Category | undefined) => {
      void navigate({ search: (current) => ({ ...current, category }) })
    }, [navigate])
    return (
      <ComponentListPage
        q={search.q}
        category={search.category}
        onSearchChange={onSearchChange}
        onCategoryChange={onCategoryChange}
      />
    )
  },
})

const newComponentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/components/new',
  component: NewComponentPage,
})

const editComponentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/components/$componentId',
  component: function EditComponentRoute() {
    const { componentId } = editComponentRoute.useParams()
    return <EditComponentPage componentId={componentId} />
  },
})

const routeTree = rootRoute.addChildren([indexRoute, componentsRoute, newComponentRoute, editComponentRoute])

export const router = createRouter({ routeTree })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
