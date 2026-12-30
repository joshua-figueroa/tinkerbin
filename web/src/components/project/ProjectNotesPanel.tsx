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

function wordCount(notes: string): string {
  const words = notes.match(/\S+/g)?.length ?? 0
  return words === 0 ? 'Empty' : `${words} ${words === 1 ? 'word' : 'words'}`
}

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
      <div>
        {/* The header sits flush on the text box, like the Diagram header on the wiring panel. */}
        <div className="flex min-h-11 items-center rounded-t-md border border-b-0 border-border bg-header px-3 py-1.5">
          <Label htmlFor="project-notes" className="text-[13px] font-semibold text-muted-foreground">Notes</Label>
          <span className="ml-2.5 font-mono text-[12px] tracking-[-0.01em] text-muted-foreground">{wordCount(value)}</span>
        </div>
        <Textarea
          id="project-notes"
          className="min-h-64 rounded-t-none bg-card text-[14px] leading-relaxed"
        maxLength={maxNotesLength}
        value={value}
        placeholder="Pin choices, things to try, what went wrong…"
        onChange={(event) => {
          setJustSaved(false)
          onChange(event.currentTarget.value)
        }}
        />
      </div>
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
