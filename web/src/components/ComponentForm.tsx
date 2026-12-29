import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { ApiError } from '@/api/client'
import type { Category, ComponentInput } from '@/api/types'
import { LoadingStatus } from '@/components/LoadingStatus'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { CategoryBand } from './CategoryBand'
import { LocationInput } from './LocationInput'
import { SpecsEditor } from './SpecsEditor'

interface ComponentFormProps {
  initial?: ComponentInput
  categories: Category[]
  onSubmit: (input: ComponentInput) => Promise<void>
  submitLabel: string
  formId: string
  /**
   * `editable` shows the Quantity and Location fields (add screen). `hidden` leaves them out
   * because the stock panel owns them (edit screen); the page must then ignore what is submitted.
   */
  quantityField: 'editable' | 'hidden'
  /**
   * `inline` renders the submit button below the fields. `external` renders none: the page
   * supplies its own `<button type="submit" form={formId}>`.
   */
  submitPlacement: 'inline' | 'external'
  /** Lets a page with an external submit button show the saving state. */
  onPendingChange?: (pending: boolean) => void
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

export function ComponentForm({
  initial,
  categories,
  onSubmit,
  submitLabel,
  formId,
  quantityField,
  submitPlacement,
  onPendingChange,
}: ComponentFormProps) {
  const [input, setInput] = useState<ComponentInput>(() => initial ?? emptyInput())
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [existingComponentId, setExistingComponentId] = useState('')
  const [specsValid, setSpecsValid] = useState(true)
  const [pending, setPending] = useState(false)

  useEffect(() => onPendingChange?.(pending), [pending, onPendingChange])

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
    setExistingComponentId('')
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
        setExistingComponentId(existingComponentIdFrom(error))
      } else {
        setFormError(error instanceof Error ? error.message : 'Unable to save component')
      }
    } finally {
      setPending(false)
    }
  }

  // The current category stays selectable while the category list is loading, or if the server
  // sent one this build does not list.
  const categoryOptions = categories.includes(input.category) ? categories : [input.category, ...categories]

  return (
    <form className="space-y-3.5" id={formId} onSubmit={submit}>
      <Field id="component-name" label="Name" error={fieldErrors.name}>
        <Input
          autoComplete="off"
          id="component-name"
          maxLength={120}
          required
          value={input.name}
          aria-invalid={Boolean(fieldErrors.name)}
          onChange={(event) => update('name', event.currentTarget.value)}
        />
        {existingComponentId && fieldErrors.name && (
          <p className="mt-1 text-[13px] text-muted-foreground">
            <Link className="font-medium text-foreground underline underline-offset-4" to="/components/$componentId" params={{ componentId: existingComponentId }}>
              Open the one you have
            </Link>
            {' '}to add stock to it.
          </p>
        )}
      </Field>
      <Field id="component-category" label="Category" error={fieldErrors.category}>
        <Select value={input.category} onValueChange={(category) => update('category', category as Category)}>
          <SelectTrigger
            className="w-full overflow-hidden py-0 pl-0"
            id="component-category"
            aria-invalid={Boolean(fieldErrors.category)}
          >
            <span className="flex min-w-0 items-center gap-2.5 self-stretch">
              <CategoryBand category={input.category} />
              <SelectValue>{input.category}</SelectValue>
            </span>
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            {categoryOptions.map((category) => (
              <SelectItem key={category} value={category}>
                <CategoryBand category={category} className="h-4 self-auto" />
                {category}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div className="grid gap-x-3 gap-y-3.5 sm:grid-cols-2">
        <Field id="component-manufacturer" label="Manufacturer" error={fieldErrors.manufacturer}>
          <Input id="component-manufacturer" maxLength={120} value={input.manufacturer} aria-invalid={Boolean(fieldErrors.manufacturer)} onChange={(event) => update('manufacturer', event.currentTarget.value)} />
        </Field>
        <Field id="component-part-number" label="Part number" error={fieldErrors.part_number}>
          <Input id="component-part-number" className="font-mono text-[13px]" maxLength={120} value={input.part_number} aria-invalid={Boolean(fieldErrors.part_number)} onChange={(event) => update('part_number', event.currentTarget.value)} />
        </Field>
      </div>
      {quantityField === 'editable' && (
        <div className="grid gap-x-3 gap-y-3.5 sm:grid-cols-2">
          <Field id="component-quantity" label="Quantity" error={fieldErrors.quantity}>
            <Input id="component-quantity" className="font-mono text-[13px]" type="number" min={0} max={100000} step={1} value={input.quantity} aria-invalid={Boolean(fieldErrors.quantity)} onChange={(event) => update('quantity', Number(event.currentTarget.value))} />
          </Field>
          <Field id="component-location" label="Location" error={fieldErrors.location}>
            <LocationInput id="component-location" value={input.location} invalid={Boolean(fieldErrors.location)} onChange={(location) => update('location', location)} />
          </Field>
        </div>
      )}
      <Field label="Specifications" error={fieldErrors.specs}>
        <SpecsEditor value={input.specs} onChange={(specs) => update('specs', specs)} onValidityChange={setSpecsValid} />
      </Field>
      <Field id="component-notes" label="Notes" error={fieldErrors.notes}>
        <Textarea id="component-notes" maxLength={2000} rows={3} value={input.notes} aria-invalid={Boolean(fieldErrors.notes)} onChange={(event) => update('notes', event.currentTarget.value)} />
      </Field>
      {formError && <p className="text-[13px] text-destructive" role="alert">{formError}</p>}
      {submitPlacement === 'inline' && (
        <div className="pt-1.5">
          <Button type="submit" disabled={pending || !specsValid}>
            {pending ? <LoadingStatus label="Saving…" size="inline" /> : submitLabel}
          </Button>
        </div>
      )}
    </form>
  )
}

function existingComponentIdFrom(error: ApiError): string {
  if (error.code !== 'component_exists' || typeof error.details !== 'object' || error.details === null) return ''
  const id = (error.details as { existing_component_id?: unknown }).existing_component_id
  return typeof id === 'string' ? id : ''
}

interface FieldProps {
  id?: string
  label: string
  error?: string
  children: ReactNode
}

const fieldLabelClassName = 'mb-[5px] block text-[13px] leading-[1.45] font-semibold'

function Field({ id, label, error, children }: FieldProps) {
  return (
    <div>
      {id
        ? <Label className={fieldLabelClassName} htmlFor={id}>{label}</Label>
        : <p className={fieldLabelClassName}>{label}</p>}
      {children}
      {error && <p className="mt-1 text-[13px] text-destructive" role="alert">{error}</p>}
    </div>
  )
}
