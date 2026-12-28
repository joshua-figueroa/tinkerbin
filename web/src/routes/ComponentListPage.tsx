import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { listCategories, listComponents } from '../api/client'
import type { Category } from '../api/types'

interface ComponentListPageProps {
  q: string
  category?: Category
  onSearchChange: (query: string) => void
  onCategoryChange: (category: Category | undefined) => void
}

export function ComponentListPage({
  q,
  category,
  onSearchChange,
  onCategoryChange,
}: ComponentListPageProps) {
  const [draftQuery, setDraftQuery] = useState(q)
  const componentsQuery = useQuery({
    queryKey: ['components', q, category],
    queryFn: () => listComponents({ q, category }),
  })
  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: listCategories,
  })

  useEffect(() => setDraftQuery(q), [q])
  useEffect(() => {
    if (draftQuery === q) return
    const timeout = window.setTimeout(() => onSearchChange(draftQuery.trim()), 250)
    return () => window.clearTimeout(timeout)
  }, [draftQuery, onSearchChange, q])

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Components</h1>
          <p className="mt-1 text-sm text-slate-600">Keep track of the parts in your bin.</p>
        </div>
        <Link
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
          to="/components/new"
        >
          Add component
        </Link>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="flex-1 text-sm font-medium text-slate-700">
          Search components
          <input
            className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-normal text-slate-900 shadow-sm outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200"
            type="search"
            value={draftQuery}
            onChange={(event) => setDraftQuery(event.currentTarget.value)}
            placeholder="Name or part number"
          />
        </label>
        <label className="w-full text-sm font-medium text-slate-700 sm:w-64">
          Category
          <select
            className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-normal text-slate-900 shadow-sm outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200"
            value={category ?? ''}
            onChange={(event) => onCategoryChange((event.currentTarget.value || undefined) as Category | undefined)}
          >
            <option value="">All categories</option>
            {(categoriesQuery.data ?? []).map((categoryOption) => (
              <option key={categoryOption} value={categoryOption}>
                {categoryOption}
              </option>
            ))}
          </select>
        </label>
      </div>

      {componentsQuery.isPending && <p className="text-sm text-slate-600">Loading components…</p>}
      {componentsQuery.error && <p className="text-sm text-red-700" role="alert">{componentsQuery.error.message}</p>}
      {componentsQuery.data?.length === 0 && (
        <div className="rounded-md border border-dashed border-slate-300 px-6 py-12 text-center">
          <h2 className="text-lg font-medium text-slate-900">No components yet</h2>
          <p className="mt-1 text-sm text-slate-600">Add the parts you own to get your inventory started.</p>
          <Link className="mt-4 inline-block text-sm font-medium text-blue-700 underline" to="/components/new">
            Add your first component
          </Link>
        </div>
      )}
      {componentsQuery.data && componentsQuery.data.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-slate-200">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Part number</th>
                <th className="px-4 py-3 font-medium">Category</th>
                <th className="px-4 py-3 font-medium">Quantity</th>
                <th className="px-4 py-3 font-medium">Location</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {componentsQuery.data.map((component) => (
                <tr key={component.id}>
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-900"><Link className="underline decoration-slate-300 underline-offset-2 hover:text-blue-700" to="/components/$componentId" params={{ componentId: component.id }}>{component.name}</Link></td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-700">{component.part_number || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-700">{component.category}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-700">{component.quantity}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-700">{component.location || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
