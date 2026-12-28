import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface SpecRow {
  id: number
  key: string
  value: string
}

interface SpecsEditorProps {
  value: Record<string, unknown>
  onChange: (value: Record<string, unknown>) => void
  onValidityChange?: (valid: boolean) => void
}

function displayValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value) ?? ''
}

function parsedValue(value: string): unknown {
  const trimmed = value.trim()
  if (trimmed.length === 0) return value
  const number = Number(trimmed)
  return Number.isFinite(number) ? number : value
}

function duplicateKeys(rows: SpecRow[]): Set<string> {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const row of rows) {
    const key = row.key.trim()
    if (!key) continue
    if (seen.has(key)) duplicates.add(key)
    seen.add(key)
  }
  return duplicates
}

export function SpecsEditor({ value, onChange, onValidityChange }: SpecsEditorProps) {
  const [nextID, setNextID] = useState(Object.keys(value).length)
  const [rows, setRows] = useState<SpecRow[]>(() =>
    Object.entries(value).map(([key, rowValue], id) => ({ id, key, value: displayValue(rowValue) })),
  )
  const duplicates = duplicateKeys(rows)

  useEffect(() => onValidityChange?.(duplicates.size === 0), [duplicates.size, onValidityChange])

  function updateRows(nextRows: SpecRow[]) {
    setRows(nextRows)
    const nextValue: Record<string, unknown> = {}
    for (const row of nextRows) {
      const key = row.key.trim()
      if (key) nextValue[key] = parsedValue(row.value)
    }
    onChange(nextValue)
  }

  function addRow() {
    const id = nextID
    setNextID((current) => current + 1)
    updateRows([...rows, { id, key: '', value: '' }])
  }

  return (
    <div>
      {rows.map((row) => (
        <div className="mb-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_36px] gap-1.5" key={row.id}>
          <label className="sr-only" htmlFor={`spec-key-${row.id}`}>Specification name</label>
          <Input
            id={`spec-key-${row.id}`}
            value={row.key}
            placeholder="Key"
            aria-invalid={duplicates.has(row.key.trim())}
            onChange={(event) => updateRows(rows.map((candidate) => candidate.id === row.id
              ? { ...candidate, key: event.currentTarget.value }
              : candidate))}
          />
          <label className="sr-only" htmlFor={`spec-value-${row.id}`}>Specification value</label>
          <Input
            className="font-mono text-[13px]"
            id={`spec-value-${row.id}`}
            value={row.value}
            placeholder="Value"
            onChange={(event) => updateRows(rows.map((candidate) => candidate.id === row.id
              ? { ...candidate, value: event.currentTarget.value }
              : candidate))}
          />
          <Button
            className="size-9 text-muted-foreground"
            type="button"
            variant="outline"
            size="icon"
            onClick={() => updateRows(rows.filter((candidate) => candidate.id !== row.id))}
            aria-label="Remove specification"
          >
            <X aria-hidden="true" />
          </Button>
          {duplicates.has(row.key.trim()) && (
            <p className="col-span-3 text-[13px] text-destructive" role="alert">Duplicate key: {row.key.trim()}</p>
          )}
        </div>
      ))}
      <Button className="mt-0.5" type="button" variant="outline" onClick={addRow}>
        Add specification
      </Button>
    </div>
  )
}
