import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createComponent, listCategories } from '../api/client'
import type { ComponentInput } from '../api/types'
import { ComponentForm } from '../components/ComponentForm'

export function NewComponentPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const categoriesQuery = useQuery({ queryKey: ['categories'], queryFn: listCategories })

  async function submit(input: ComponentInput) {
    await createComponent(input)
    await queryClient.invalidateQueries({ queryKey: ['components'] })
    await navigate({ to: '/components' })
  }

  return (
    <section className="space-y-6">
      <div>
        <Link className="text-sm text-blue-700 underline" to="/components">Back to components</Link>
        <h1 className="mt-3 text-2xl font-semibold text-slate-900">Add component</h1>
      </div>
      {categoriesQuery.error && <p className="text-sm text-red-700" role="alert">{categoriesQuery.error.message}</p>}
      <ComponentForm
        categories={categoriesQuery.data ?? []}
        onSubmit={submit}
        submitLabel="Create component"
      />
    </section>
  )
}
