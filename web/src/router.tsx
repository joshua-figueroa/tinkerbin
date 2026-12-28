import { createRootRoute, createRoute, createRouter, Link, Outlet, redirect, useNavigate } from '@tanstack/react-router'
import type { SearchSchemaInput } from '@tanstack/react-router'
import { useCallback } from 'react'
import { isCategory } from './api/types'
import type { Category } from './api/types'
import { Button } from './components/ui/button'
import { ComponentListPage } from './routes/ComponentListPage'
import { EditComponentPage } from './routes/EditComponentPage'
import { NewComponentPage } from './routes/NewComponentPage'

function RootLayout() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-6xl px-4 pt-4 pb-12">
        <header className="flex items-center justify-between gap-4 border-b border-border pb-3.5">
          <Link
            className="rounded-sm text-[19px] leading-none font-extrabold tracking-[-0.02em] font-stretch-[125%] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:ring-[3px] focus-visible:ring-primary/20"
            to="/components"
          >
            Tinkerbin
          </Link>
          <Button asChild>
            <Link to="/components/new">Add component</Link>
          </Button>
        </header>
        <main>
          <Outlet />
        </main>
      </div>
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
