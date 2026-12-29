import { createRootRoute, createRoute, createRouter, Link, Outlet, redirect, useNavigate, useRouterState } from '@tanstack/react-router'
import type { RouterHistory, SearchSchemaInput } from '@tanstack/react-router'
import { useCallback, useEffect } from 'react'
import tinkerbinLogo from './assets/tinkerbin-logo.png'
import { isCategory } from './api/types'
import type { Category } from './api/types'
import { ThemeSwitcher } from './components/ThemeSwitcher'
import { Button } from './components/ui/button'
import { rememberComponentListSearch } from './lib/componentListReturn'
import { defaultProjectTab, isProjectTab } from './lib/projectTabs'
import type { ProjectTab } from './lib/projectTabs'
import { ComponentListPage } from './routes/ComponentListPage'
import { ComponentPage } from './routes/ComponentPage'
import { NewComponentPage } from './routes/NewComponentPage'
import { IdeasPage } from './routes/IdeasPage'
import { ProjectPage } from './routes/ProjectPage'
import { ProjectsPage } from './routes/ProjectsPage'
import { SettingsPage } from './routes/SettingsPage'

const navClass = 'rounded-sm px-2.5 py-2 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-muted aria-[current=page]:font-semibold'

function RootLayout() {
  const isInventory = useRouterState({ select: ({ location }) => location.pathname.startsWith('/components') })
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-6xl px-4 pt-4 pb-12">
        <header className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 border-b border-border pb-3.5 sm:grid-cols-[auto_1fr_auto]">
          <Link
            className="col-start-1 row-start-1 w-fit rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:ring-[3px] focus-visible:ring-primary/20"
            to="/components"
          >
            <img alt="Tinkerbin" className="block h-auto w-36 sm:w-40 dark:brightness-0 dark:invert dark:opacity-90" src={tinkerbinLogo} />
          </Link>
          <nav aria-label="Main navigation" className="col-span-2 row-start-2 flex flex-wrap gap-1 sm:col-span-1 sm:col-start-2 sm:row-start-1">
            <Link className={navClass} to="/components">Components</Link>
            <Link className={navClass} to="/ideas">Ideas</Link>
            <Link className={navClass} to="/projects" activeOptions={{ exact: false }}>Projects</Link>
            <Link className={navClass} to="/settings">Settings</Link>
          </nav>
          <div className="col-start-2 row-start-1 flex items-center gap-2 sm:col-start-3">
            {isInventory && (
              <Button asChild>
                <Link to="/components/new">Add component</Link>
              </Button>
            )}
            <ThemeSwitcher />
          </div>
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
  // Defaults are left out of the result so they stay out of the address bar: no `?q=` or `?page=1`.
  validateSearch: (search: { q?: string; category?: Category; page?: number } & SearchSchemaInput) => ({
    q: typeof search.q === 'string' && search.q !== '' ? search.q : undefined,
    category: isCategory(search.category) ? search.category : undefined,
    page: typeof search.page === 'number' && Number.isInteger(search.page) && search.page > 1 ? search.page : undefined,
  }),
  component: function InventoryListRoute() {
    const search = componentsRoute.useSearch()
    const navigate = useNavigate({ from: '/components' })
    // "Back to components" on a component's page returns here, not to the start of the list.
    useEffect(() => rememberComponentListSearch(search), [search])
    // A new search or category starts again from the first page.
    const onSearchChange = useCallback((q: string) => {
      void navigate({ search: (current) => ({ ...current, q: q === '' ? undefined : q, page: undefined }) })
    }, [navigate])
    const onCategoryChange = useCallback((category: Category | undefined) => {
      void navigate({ search: (current) => ({ ...current, category, page: undefined }) })
    }, [navigate])
    const onPageChange = useCallback((page: number) => {
      void navigate({ search: (current) => ({ ...current, page: page > 1 ? page : undefined }) })
    }, [navigate])
    return (
      <ComponentListPage
        q={search.q ?? ''}
        category={search.category}
        page={search.page ?? 1}
        onSearchChange={onSearchChange}
        onCategoryChange={onCategoryChange}
        onPageChange={onPageChange}
      />
    )
  },
})

const newComponentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/components/new',
  component: NewComponentPage,
})

const componentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/components/$componentId',
  component: function ComponentRoute() {
    const { componentId } = componentRoute.useParams()
    return <ComponentPage key={componentId} componentId={componentId} />
  },
})

const ideasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/ideas',
  component: IdeasPage,
})

const projectsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects',
  component: ProjectsPage,
})

const projectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId',
  validateSearch: (search: { tab?: ProjectTab } & SearchSchemaInput) => ({
    tab: isProjectTab(search.tab) && search.tab !== defaultProjectTab ? search.tab : undefined,
  }),
  component: function ProjectRoute() {
    const { projectId } = projectRoute.useParams()
    // Keyed so one project's unsaved edits never carry over to another.
    return <ProjectPage key={projectId} projectId={projectId} />
  },
})

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: SettingsPage,
})

const routeTree = rootRoute.addChildren([
  indexRoute, componentsRoute, newComponentRoute, componentRoute, ideasRoute, projectsRoute, projectRoute, settingsRoute,
])

export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, history })
}

export const router = createAppRouter()

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
