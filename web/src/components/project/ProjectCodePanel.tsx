import { useState } from 'react'
import { ApiError } from '@/api/client'
import { AiDraftNote } from '@/components/project/AiDraftNote'
import { CopyAndDownloadButtons } from '@/components/project/CopyAndDownloadButtons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { errorMessage } from '@/lib/projectLabels'

interface ProjectCodePanelProps {
  /** The filename and code in the editor: saved, or the unsaved draft. */
  filename: string
  code: string
  hasUnsavedChanges: boolean
  fromAiDraft: boolean
  disabled: boolean
  onFilenameChange: (filename: string) => void
  onCodeChange: (code: string) => void
  onDiscard: () => void
  onSave: () => Promise<void>
}

// The same rule the server and the database enforce.
const filenamePattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const filenameRule = 'Use 1 to 64 letters, digits, dots, dashes or underscores, starting with a letter or digit.'

/** The project's one code file. The page owns the draft so it survives switching tabs. */
export function ProjectCodePanel({ filename, code, hasUnsavedChanges, fromAiDraft, disabled, onFilenameChange, onCodeChange, onDiscard, onSave }: ProjectCodePanelProps) {
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [justSaved, setJustSaved] = useState(false)
  const filenameIsValid = filenamePattern.test(filename)
  const filenameError = filenameIsValid ? fieldErrors.filename : filenameRule

  function clearMessages() {
    setError('')
    setFieldErrors({})
    setJustSaved(false)
  }

  async function save() {
    clearMessages()
    try {
      await onSave()
      setJustSaved(true)
    } catch (saveError) {
      if (saveError instanceof ApiError) setFieldErrors(saveError.fields)
      setError(errorMessage(saveError, 'Unable to save the code'))
    }
  }

  return (
    <div className="space-y-4">
      {fromAiDraft && code !== '' && <AiDraftNote what="code" />}

      <div className="flex max-w-xs flex-col gap-1.5">
        <Label htmlFor="project-code-filename">Filename</Label>
        <Input
          id="project-code-filename"
          className="font-mono text-[13px]"
          maxLength={64}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-invalid={filenameError !== undefined}
          aria-describedby={filenameError ? 'project-code-filename-error' : undefined}
          value={filename}
          onChange={(event) => {
            clearMessages()
            onFilenameChange(event.currentTarget.value)
          }}
        />
        {filenameError && <p className="text-[13px] text-destructive" id="project-code-filename-error">{filenameError}</p>}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="project-code">Code</Label>
        <Textarea
          id="project-code"
          className="max-h-[70vh] min-h-64 overflow-auto font-mono text-[12.5px] leading-relaxed whitespace-pre"
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-invalid={fieldErrors.code !== undefined}
          placeholder="void setup() {&#10;}&#10;&#10;void loop() {&#10;}"
          value={code}
          onChange={(event) => {
            clearMessages()
            onCodeChange(event.currentTarget.value)
          }}
        />
        {fieldErrors.code && <p className="text-[13px] text-destructive">Code {fieldErrors.code}</p>}
      </div>

      {error && <p className="text-[13px] text-destructive" role="alert">{error}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={disabled || !hasUnsavedChanges || !filenameIsValid} onClick={() => void save()}>Save code</Button>
        {hasUnsavedChanges && <Button type="button" variant="outline" disabled={disabled} onClick={() => { clearMessages(); onDiscard() }}>Discard changes</Button>}
        <CopyAndDownloadButtons filename={filenameIsValid ? filename : 'sketch.ino'} text={code} mimeType="text/plain" />
      </div>
      <p className="text-[13px] text-muted-foreground" role="status">
        {hasUnsavedChanges ? 'Unsaved changes' : justSaved ? 'Code saved' : ''}
      </p>
    </div>
  )
}
