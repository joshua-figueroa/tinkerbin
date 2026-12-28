import { useEffect, useState } from 'react'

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
    <div className="space-y-3">
      <div className="space-y-2">
        {rows.map((row) => (
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]" key={row.id}>
            <label className="sr-only" htmlFor={`spec-key-${row.id}`}>Specification name</label>
            <input
              className="rounded-md border border-slate-300 px-3 py-2 text-sm"
              id={`spec-key-${row.id}`}
              value={row.key}
              placeholder="Key"
              onChange={(event) => updateRows(rows.map((candidate) => candidate.id === row.id
                ? { ...candidate, key: event.currentTarget.value }
                : candidate))}
            />
            <label className="sr-only" htmlFor={`spec-value-${row.id}`}>Specification value</label>
            <input
              className="rounded-md border border-slate-300 px-3 py-2 text-sm"
              id={`spec-value-${row.id}`}
              value={row.value}
              placeholder="Value"
              onChange={(event) => updateRows(rows.map((candidate) => candidate.id === row.id
                ? { ...candidate, value: event.currentTarget.value }
                : candidate))}
            />
            <button
              className="rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
              type="button"
              onClick={() => updateRows(rows.filter((candidate) => candidate.id !== row.id))}
              aria-label="Remove specification"
            >
              Remove
            </button>
            {duplicates.has(row.key.trim()) && (
              <p className="text-sm text-red-700 sm:col-span-3" role="alert">Duplicate key: {row.key.trim()}</p>
            )}
          </div>
        ))}
      </div>
      <button
        className="rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
        type="button"
        onClick={addRow}
      >
        Add specification
      </button>
    </div>
  )
}
