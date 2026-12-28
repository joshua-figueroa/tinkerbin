import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ApiError } from '../api/client'
import type { Category, ComponentInput } from '../api/types'
import { SpecsEditor } from './SpecsEditor'

interface ComponentFormProps {
  initial?: ComponentInput
  categories: Category[]
  onSubmit: (input: ComponentInput) => Promise<void>
  submitLabel: string
}

function emptyInput(): ComponentInput {
  return {
    name: '',
    category: 'other',
    manufacturer: '',
    part_number: '',
    quantity: 0,
    location: '',
    specs: {},
    notes: '',
  }
}

export function ComponentForm({ initial, categories, onSubmit, submitLabel }: ComponentFormProps) {
  const [input, setInput] = useState<ComponentInput>(() => initial ?? emptyInput())
  const initialQuantity = initial?.quantity
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [specsValid, setSpecsValid] = useState(true)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (initialQuantity !== undefined) {
      setInput((current) => ({ ...current, quantity: initialQuantity }))
    }
  }, [initialQuantity])

  function update<K extends keyof ComponentInput>(field: K, value: ComponentInput[K]) {
    setInput((current) => ({ ...current, [field]: value }))
    setFieldErrors((current) => ({ ...current, [field]: '' }))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!specsValid) {
      setFormError('Remove duplicate specification keys before saving.')
      return
    }
    setPending(true)
    setFormError('')
    setFieldErrors({})
    const normalized: ComponentInput = {
      ...input,
      name: input.name.trim(),
      manufacturer: input.manufacturer.trim(),
      part_number: input.part_number.trim(),
      location: input.location.trim(),
      notes: input.notes.trim(),
      quantity: Number(input.quantity),
    }
    try {
      await onSubmit(normalized)
    } catch (error) {
      if (error instanceof ApiError) {
        setFieldErrors(error.fields)
        setFormError(error.fields.name ? '' : error.message)
      } else {
        setFormError(error instanceof Error ? error.message : 'Unable to save component')
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <form className="max-w-3xl space-y-5" onSubmit={submit}>
      <Field id="component-name" label="Name" error={fieldErrors.name}>
        <input
          autoComplete="off"
          className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          id="component-name"
          maxLength={120}
          required
          value={input.name}
          onChange={(event) => update('name', event.currentTarget.value)}
        />
      </Field>
      <Field id="component-category" label="Category" error={fieldErrors.category}>
        <select
          className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          id="component-category"
          value={input.category}
          onChange={(event) => update('category', event.currentTarget.value as Category)}
        >
          {categories.map((category) => <option key={category} value={category}>{category}</option>)}
        </select>
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="component-manufacturer" label="Manufacturer" error={fieldErrors.manufacturer}>
          <input id="component-manufacturer" className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm" maxLength={120} value={input.manufacturer} onChange={(event) => update('manufacturer', event.currentTarget.value)} />
        </Field>
        <Field id="component-part-number" label="Part number" error={fieldErrors.part_number}>
          <input id="component-part-number" className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm" maxLength={120} value={input.part_number} onChange={(event) => update('part_number', event.currentTarget.value)} />
        </Field>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="component-quantity" label="Quantity" error={fieldErrors.quantity}>
          <input id="component-quantity" className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm" type="number" min={0} max={100000} step={1} value={input.quantity} onChange={(event) => update('quantity', Number(event.currentTarget.value))} />
        </Field>
        <Field id="component-location" label="Location" error={fieldErrors.location}>
          <input id="component-location" className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm" maxLength={120} value={input.location} onChange={(event) => update('location', event.currentTarget.value)} />
        </Field>
      </div>
      <Field label="Specifications" error={fieldErrors.specs}>
        <SpecsEditor value={input.specs} onChange={(specs) => update('specs', specs)} onValidityChange={setSpecsValid} />
      </Field>
      <Field id="component-notes" label="Notes" error={fieldErrors.notes}>
        <textarea id="component-notes" className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm" maxLength={2000} rows={4} value={input.notes} onChange={(event) => update('notes', event.currentTarget.value)} />
      </Field>
      {formError && <p className="text-sm text-red-700" role="alert">{formError}</p>}
      <button
        className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60"
        type="submit"
        disabled={pending || !specsValid}
      >
        {pending ? 'Saving…' : submitLabel}
      </button>
    </form>
  )
}

interface FieldProps {
  id?: string
  label: string
  error?: string
  children: ReactNode
}

function Field({ id, label, error, children }: FieldProps) {
  return (
    <div className="block text-sm font-medium text-slate-700">
      {id ? <label htmlFor={id}>{label}</label> : <p>{label}</p>}
      {children}
      {error && <span className="mt-1 block text-sm font-normal text-red-700" role="alert">{error}</span>}
    </div>
  )
}
