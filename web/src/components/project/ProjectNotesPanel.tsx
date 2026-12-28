import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { errorMessage } from '@/lib/projectLabels'

interface ProjectNotesPanelProps {
  /** The text in the box: the saved notes, or the unsaved draft. */
  value: string
  hasUnsavedChanges: boolean
  disabled: boolean
  onChange: (notes: string) => void
  onSave: () => Promise<void>
}

const maxNotesLength = 20000

/** Plain text notes. The page owns the draft so it survives switching tabs. */
export function ProjectNotesPanel({ value, hasUnsavedChanges, disabled, onChange, onSave }: ProjectNotesPanelProps) {
  const [error, setError] = useState('')
  const [justSaved, setJustSaved] = useState(false)

  async function save() {
    setError('')
    setJustSaved(false)
    try {
      await onSave()
      setJustSaved(true)
    } catch (saveError) {
      setError(errorMessage(saveError, 'Unable to save notes'))
    }
  }

  return (
    <div className="space-y-2.5">
      <Label htmlFor="project-notes">Notes</Label>
      <Textarea
        id="project-notes"
        className="min-h-64 text-[14px] leading-relaxed"
        maxLength={maxNotesLength}
        value={value}
        placeholder="Pin choices, things to try, what went wrong…"
        onChange={(event) => {
          setJustSaved(false)
          onChange(event.currentTarget.value)
        }}
      />
      {error && <p className="text-[13px] text-destructive" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={disabled || !hasUnsavedChanges} onClick={() => void save()}>Save notes</Button>
        <p className="text-[13px] text-muted-foreground" role="status">
          {hasUnsavedChanges ? 'Unsaved changes' : justSaved ? 'Notes saved' : ''}
        </p>
      </div>
    </div>
  )
}
