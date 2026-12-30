import { PencilIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cn } from 'cn'
import { useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, deleteComponent, getComponent, listCategories, listComponentProjects, updateComponent } from '@/api/client'
import type { Component, ComponentInput } from '@/api/types'
import { BackToComponentsLink } from '@/components/BackToComponentsLink'
import { lastComponentListSearch } from '@/lib/componentListReturn'
import { CategoryBand } from '@/components/CategoryBand'
import { ComponentDetails } from '@/components/ComponentDetails'
import { ComponentForm } from '@/components/ComponentForm'
import { ComponentDrawingPanel } from '@/components/ComponentDrawingPanel'
import type { DrawingDraftDetails } from '@/components/DrawingDraftForm'
import { DeleteComponentDialog } from '@/components/DeleteComponentDialog'
import { PageTitle } from '@/components/PageTitle'
import { LoadingStatus } from '@/components/LoadingStatus'
import { StockPanel } from '@/components/StockPanel'
import { Button } from '@/components/ui/button'

const editFormId = 'edit-component-form'

interface ComponentPageProps {
  componentId: string
}

function componentInput(component: Component): ComponentInput {
  return {
    name: component.name,
    category: component.category,
    manufacturer: component.manufacturer,
    part_number: component.part_number,
    stock: component.stock,
    specs: component.specs,
    notes: component.notes,
  }
}

export function ComponentPage({ componentId }: ComponentPageProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [drawingDetails, setDrawingDetails] = useState<DrawingDraftDetails>()
  const editButton = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)
  const [deleteError, setDeleteError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [saving, setSaving] = useState(false)
  const componentQuery = useQuery({
    queryKey: ['component', componentId],
    queryFn: () => getComponent(componentId),
  })
  const categoriesQuery = useQuery({ queryKey: ['categories'], queryFn: listCategories })
  // The delete dialog names these. The server checks again when the delete is sent.
  const projectsQuery = useQuery({
    queryKey: ['component', componentId, 'projects'],
    queryFn: () => listComponentProjects(componentId),
  })

  useEffect(() => {
    if (wasEditing.current && !editing) editButton.current?.focus()
    wasEditing.current = editing
  }, [editing])

  async function save(input: ComponentInput) {
    // Stock may have changed since this page loaded, so it is never sent.
    const { stock: _stock, ...details } = input
    setSaving(true)
    try {
      const updated = await updateComponent(componentId, details)
      queryClient.setQueryData(['component', componentId], updated)
      void queryClient.invalidateQueries({ queryKey: ['components'] })
      setEditing(false)
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    setDeleting(true)
    setDeleteError('')
    try {
      await deleteComponent(componentId)
      await queryClient.invalidateQueries({ queryKey: ['components'] })
      // Project lines that listed this component are now parts to buy.
      void queryClient.invalidateQueries({ queryKey: ['project'] })
      void queryClient.invalidateQueries({ queryKey: ['component-drawings'] })
      await queryClient.removeQueries({ queryKey: ['component', componentId] })
      await navigate({ to: '/components', search: lastComponentListSearch() })
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Unable to delete component')
      // A refusal means a project took parts since the dialog opened: show which.
      void projectsQuery.refetch()
    } finally {
      setDeleting(false)
    }
  }

  if (componentQuery.isPending) return <LoadingStatus label="Loading component…" className="mt-6" />
  if (!componentQuery.data) {
    const notFound = !componentQuery.error || (componentQuery.error instanceof ApiError && componentQuery.error.status === 404)
    return (
      <section>
        <BackToComponentsLink />
        {notFound ? <p className="mt-3">Component not found</p> : (
          <div className="mt-3 rounded-md border border-border bg-card p-4">
            <p role="alert">{componentQuery.error?.message}</p>
            <Button variant="outline" className="mt-3" onClick={() => void componentQuery.refetch()}>Try again</Button>
          </div>
        )}
      </section>
    )
  }

  const component = componentQuery.data

  return (
    <section>
      <BackToComponentsLink />
      <header
        className={cn(
          'flex flex-wrap items-start justify-between gap-x-5 gap-y-2.5 py-3',
          // Stays in reach while a long form scrolls.
          editing && 'sticky top-0 z-10 -mx-4 bg-background px-4',
        )}
      >
        <div className={editing ? 'min-w-0 flex-[1_1_20rem]' : 'min-w-0 flex-[1_1_12rem]'}>
          <PageTitle className={editing ? 'truncate' : undefined}>{component.name}</PageTitle>
          {!editing && <ComponentSummary component={component} />}
        </div>
        {/* Without the keys React reuses the edit button as the submit button, and the click that opens the form also submits it. */}
        {editing ? (
          <div key="editing" className="flex flex-wrap gap-2 max-sm:[&>button]:px-2.5">
            <Button type="button" variant="outline" disabled={saving} onClick={() => setEditing(false)}>Cancel</Button>
            <Button type="submit" form={editFormId} disabled={saving}>
              {saving ? <LoadingStatus label="Saving…" size="inline" instead="Save changes" /> : 'Save changes'}
            </Button>
          </div>
        ) : (
          <div key="reading" className="flex flex-wrap gap-2">
            <DeleteComponentDialog componentName={component.name} deleting={deleting} projects={projectsQuery.data ?? []} onConfirm={() => void remove()} />
            <Button
              ref={editButton}
              type="button"
              variant="outline"
              size="icon-lg"
              className="size-[34px]"
              aria-label="Edit details"
              title="Edit details"
              onClick={() => {
                setDrawingDetails({ name: component.name, manufacturer: component.manufacturer, partNumber: component.part_number })
                setEditing(true)
              }}
            >
              <PencilIcon />
            </Button>
          </div>
        )}
      </header>
      {deleteError && <p className="mb-3 text-[13px] text-destructive" role="alert">{deleteError}</p>}
      {editing && (
        <>
          {categoriesQuery.isPending && <LoadingStatus label="Loading component categories…" className="mb-3 text-[13px]" />}
          {categoriesQuery.error && <p className="mb-3 text-destructive" role="alert">{categoriesQuery.error.message}</p>}
        </>
      )}
      {/* The second row takes up the drawing's height, so the stock panel keeps its own. */}
      <div className="mt-4 grid items-start gap-6 md:grid-cols-[310px_minmax(0,1fr)] md:grid-rows-[auto_1fr] lg:grid-cols-[400px_minmax(0,1fr)]">
        <div className="min-w-0 md:col-start-2 md:row-start-1">
          <StockPanel component={component} />
        </div>
        <div className="min-w-0 md:col-start-1 md:row-span-2 md:row-start-1">
          <ComponentDrawingPanel component={component} details={editing ? drawingDetails : undefined} />
        </div>
        <div className={cn('min-w-0 md:col-start-2 md:row-start-2', editing && 'max-md:order-first')}>
          {editing ? (
            <ComponentForm
              initial={componentInput(component)}
              categories={categoriesQuery.data ?? []}
              onSubmit={save}
              onInputChange={(input) => setDrawingDetails({ name: input.name, manufacturer: input.manufacturer, partNumber: input.part_number })}
              formId={editFormId}
              stockFields="hidden"
              autoFocusName
            />
          ) : (
            <ComponentDetails component={component} />
          )}
        </div>
      </div>
    </section>
  )
}

function ComponentSummary({ component }: { component: Component }) {
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
      <span className="flex items-center gap-2">
        <CategoryBand category={component.category} className="h-4 self-auto" />
        {component.category}
      </span>
      {component.manufacturer && <span className="wrap-anywhere">{component.manufacturer}</span>}
      {component.part_number && <span className="font-mono text-[13px] wrap-anywhere">{component.part_number}</span>}
    </p>
  )
}
