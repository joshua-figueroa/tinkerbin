import { useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createComponent, listCategories } from '@/api/client'
import type { ComponentInput } from '@/api/types'
import { BackToComponentsLink } from '@/components/BackToComponentsLink'
import { ComponentForm } from '@/components/ComponentForm'
import { PageTitle } from '@/components/PageTitle'
import { LoadingStatus } from '@/components/LoadingStatus'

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
    <section>
      <BackToComponentsLink />
      <PageTitle className="mt-2.5">Add component</PageTitle>
      {categoriesQuery.isPending && <LoadingStatus label="Loading component categories…" className="mt-3 text-[13px]" />}
      {categoriesQuery.error && <p className="mt-3 text-destructive" role="alert">{categoriesQuery.error.message}</p>}
      <div className="mt-4 max-w-2xl">
        <ComponentForm
          categories={categoriesQuery.data ?? []}
          onSubmit={submit}
          submitLabel="Create component"
          formId="new-component-form"
          quantityField="editable"
          submitPlacement="inline"
        />
      </div>
    </section>
  )
}
