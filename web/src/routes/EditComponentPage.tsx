import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, deleteComponent, getComponent, listCategories, listComponentProjects, updateComponent } from '@/api/client'
import type { Component, ComponentInput } from '@/api/types'
import { BackToComponentsLink } from '@/components/BackToComponentsLink'
import { lastComponentListSearch } from '@/lib/componentListReturn'
import { ComponentForm } from '@/components/ComponentForm'
import { ComponentDrawingPanel } from '@/components/ComponentDrawingPanel'
import { DeleteComponentDialog } from '@/components/DeleteComponentDialog'
import { PageTitle } from '@/components/PageTitle'
import { LoadingStatus } from '@/components/LoadingStatus'
import { StockPanel } from '@/components/StockPanel'
import { Button } from '@/components/ui/button'

const editFormId = 'edit-component-form'

interface EditComponentPageProps {
  componentId: string
}

function componentInput(component: Component): ComponentInput {
  return {
    name: component.name,
    category: component.category,
    manufacturer: component.manufacturer,
    part_number: component.part_number,
    quantity: component.quantity,
    location: '',
    specs: component.specs,
    notes: component.notes,
  }
}

export function EditComponentPage({ componentId }: EditComponentPageProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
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

  async function save(input: ComponentInput) {
    // Stock may have changed since this page loaded, so it is never sent.
    const { quantity: _quantity, location: _location, ...details } = input
    const updated = await updateComponent(componentId, details)
    queryClient.setQueryData(['component', componentId], updated)
    await queryClient.invalidateQueries({ queryKey: ['components'] })
    await navigate({ to: '/components', search: lastComponentListSearch() })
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
  if (componentQuery.error instanceof ApiError && componentQuery.error.status === 404) {
    return <p className="mt-6">Component not found</p>
  }
  if (componentQuery.error) return <p className="mt-6 text-destructive" role="alert">{componentQuery.error.message}</p>
  if (!componentQuery.data) return <p className="mt-6">Component not found</p>

  const component = componentQuery.data

  return (
    <section>
      <BackToComponentsLink />
      <PageTitle className="mt-2.5">{component.name}</PageTitle>
      {categoriesQuery.isPending && <LoadingStatus label="Loading component categories…" className="mt-3 text-[13px]" />}
      {projectsQuery.isPending && <LoadingStatus label="Checking project use…" className="mt-3 text-[13px]" />}
      {categoriesQuery.error && <p className="mt-3 text-destructive" role="alert">{categoriesQuery.error.message}</p>}
      <div className="mt-4 grid items-start gap-5 sm:grid-cols-[minmax(0,1fr)_208px]">
        <div className="order-first sm:order-last">
          <StockPanel component={component} />
        </div>
        <ComponentForm
          key={component.id}
          initial={componentInput(component)}
          categories={categoriesQuery.data ?? []}
          onSubmit={save}
          submitLabel="Save changes"
          formId={editFormId}
          quantityField="hidden"
          submitPlacement="external"
          onPendingChange={setSaving}
        />
      </div>
      <ComponentDrawingPanel key={component.id} component={component} />
      <footer className="mt-5 border-t border-border pt-4">
        {deleteError && <p className="mb-3 text-[13px] text-destructive" role="alert">{deleteError}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <DeleteComponentDialog componentName={component.name} deleting={deleting} projects={projectsQuery.data ?? []} onConfirm={() => void remove()} />
          <Button type="submit" form={editFormId} disabled={saving}>
            {saving ? <LoadingStatus label="Saving…" size="inline" /> : 'Save changes'}
          </Button>
        </div>
      </footer>
    </section>
  )
}
