import { createRootRoute, createRoute, createRouter, Link, Outlet, redirect, useNavigate } from '@tanstack/react-router'
import type { RouterHistory, SearchSchemaInput } from '@tanstack/react-router'
import { useCallback, useEffect } from 'react'
import { isCategory } from './api/types'
import type { Category } from './api/types'
import { ThemeSwitcher } from './components/ThemeSwitcher'
import { WorkshopBanner } from './components/WorkshopTransfer'
import { TinkerbinLogo } from './components/TinkerbinLogo'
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

const navItems = [
  { to: '/components', label: 'Components' },
  { to: '/ideas', label: 'Ideas' },
  { to: '/projects', label: 'Projects' },
  { to: '/settings', label: 'Settings' },
] as const

const navClass = [
  'group relative flex h-11 items-center px-3 text-sm font-medium text-muted-foreground outline-none sm:h-14',
  'hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
  'aria-[current=page]:font-semibold aria-[current=page]:text-foreground',
  // The band that marks an open drawer on a project, laid along the header's bottom edge.
  'after:absolute after:inset-x-3 after:bottom-0 after:h-[3px] after:rounded-t-[2px] after:bg-primary',
  'after:scale-x-0 after:transition-transform after:duration-200 after:ease-out aria-[current=page]:after:scale-x-100',
].join(' ')

function RootLayout() {
  const navigate = useNavigate()
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 px-4">
          <Link
            className="flex h-12 items-center rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:h-14"
            to="/components"
            aria-label="Tinkerbin"
          >
            <TinkerbinLogo />
          </Link>
          <nav aria-label="Main navigation" className="order-last -mx-3 flex w-[calc(100%+1.5rem)] border-t border-row sm:order-none sm:mx-0 sm:w-auto sm:flex-1 sm:border-t-0">
            {navItems.map((item) => (
              <Link key={item.to} className={navClass} to={item.to}>
                <span className="grid">
                  <span className="col-start-1 row-start-1">{item.label}</span>
                  {/* Holds the width of the bold label, so the links do not shift as the page changes. */}
                  <span aria-hidden="true" className="invisible col-start-1 row-start-1 font-semibold">{item.label}</span>
                </span>
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center">
            <ThemeSwitcher />
          </div>
        </div>
      </header>
      <WorkshopBanner onOpen={() => void navigate({ to: '/components', replace: true, ignoreBlocker: true })} />
      <div className="mx-auto max-w-6xl px-4 pb-20">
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
  validateSearch: (search: { q?: string; category?: Category; place?: string; page?: number } & SearchSchemaInput) => ({
    q: typeof search.q === 'string' && search.q !== '' ? search.q : undefined,
    category: isCategory(search.category) ? search.category : undefined,
    // An empty place is kept: it is the drawer for parts with no location.
    place: typeof search.place === 'string' ? search.place : undefined,
    page: typeof search.page === 'number' && Number.isInteger(search.page) && search.page > 1 ? search.page : undefined,
  }),
  component: function InventoryListRoute() {
    const search = componentsRoute.useSearch()
    const navigate = useNavigate({ from: '/components' })
    // "Back to components" on a component's page returns here, not to the start of the list.
    useEffect(() => rememberComponentListSearch(search), [search])
    // A new search, category or drawer starts again from the first page.
    const onSearchChange = useCallback((q: string) => {
      void navigate({ search: (current) => ({ ...current, q: q === '' ? undefined : q, page: undefined }) })
    }, [navigate])
    const onCategoryChange = useCallback((category: Category | undefined) => {
      void navigate({ search: (current) => ({ ...current, category, page: undefined }) })
    }, [navigate])
    const onPlaceChange = useCallback((place: string | undefined) => {
      void navigate({ search: (current) => ({ ...current, place, page: undefined }) })
    }, [navigate])
    const onPageChange = useCallback((page: number) => {
      void navigate({ search: (current) => ({ ...current, page: page > 1 ? page : undefined }) })
    }, [navigate])
    return (
      <ComponentListPage
        q={search.q ?? ''}
        category={search.category}
        place={search.place}
        page={search.page ?? 1}
        onSearchChange={onSearchChange}
        onCategoryChange={onCategoryChange}
        onPlaceChange={onPlaceChange}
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
