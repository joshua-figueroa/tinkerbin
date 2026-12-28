import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, deleteComponent, getComponent, listCategories, updateComponent } from '../api/client'
import type { Component, ComponentInput } from '../api/types'
import { ComponentForm } from '../components/ComponentForm'
import { QuantityStepper } from '../components/QuantityStepper'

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
    location: component.location,
    specs: component.specs,
    notes: component.notes,
  }
}

export function EditComponentPage({ componentId }: EditComponentPageProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [deleteError, setDeleteError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const componentQuery = useQuery({
    queryKey: ['component', componentId],
    queryFn: () => getComponent(componentId),
  })
  const categoriesQuery = useQuery({ queryKey: ['categories'], queryFn: listCategories })

  async function save(input: ComponentInput) {
    const updated = await updateComponent(componentId, input)
    queryClient.setQueryData(['component', componentId], updated)
    await queryClient.invalidateQueries({ queryKey: ['components'] })
    await navigate({ to: '/components' })
  }

  async function remove() {
    if (!window.confirm('Delete this component from your inventory?')) return
    setDeleting(true)
    setDeleteError('')
    try {
      await deleteComponent(componentId)
      await queryClient.invalidateQueries({ queryKey: ['components'] })
      await queryClient.removeQueries({ queryKey: ['component', componentId] })
      await navigate({ to: '/components' })
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Unable to delete component')
    } finally {
      setDeleting(false)
    }
  }

  if (componentQuery.isPending) return <p className="text-sm text-slate-600">Loading component…</p>
  if (componentQuery.error instanceof ApiError && componentQuery.error.status === 404) {
    return <p className="text-sm text-slate-700">Component not found</p>
  }
  if (componentQuery.error) return <p className="text-sm text-red-700" role="alert">{componentQuery.error.message}</p>
  if (!componentQuery.data) return <p className="text-sm text-slate-700">Component not found</p>

  const component = componentQuery.data

  return (
    <section className="space-y-6">
      <div>
        <Link className="text-sm text-blue-700 underline" to="/components">Back to components</Link>
        <h1 className="mt-3 text-2xl font-semibold text-slate-900">Edit {component.name}</h1>
      </div>
      <div className="rounded-md border border-slate-200 bg-white p-4">
        <h2 className="mb-3 text-base font-medium text-slate-900">Quantity</h2>
        <QuantityStepper component={component} />
      </div>
      {categoriesQuery.error && <p className="text-sm text-red-700" role="alert">{categoriesQuery.error.message}</p>}
      <ComponentForm
        key={component.id}
        initial={componentInput(component)}
        categories={categoriesQuery.data ?? []}
        onSubmit={save}
        submitLabel="Save changes"
      />
      <div className="border-t border-slate-200 pt-5">
        {deleteError && <p className="mb-3 text-sm text-red-700" role="alert">{deleteError}</p>}
        <button
          className="rounded-md border border-red-300 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
          type="button"
          disabled={deleting}
          onClick={() => void remove()}
        >
          {deleting ? 'Deleting…' : 'Delete component'}
        </button>
      </div>
    </section>
  )
}
