import { useMemo, useState } from 'react'
import { diagramProblemsFrom } from '@/api/client'
import type { DiagramProblem } from '@/api/client'
import type { Project } from '@/api/types'
import { AiDraftNote } from '@/components/project/AiDraftNote'
import { CopyAndDownloadButtons } from '@/components/project/CopyAndDownloadButtons'
import { WiringDiagram } from '@/components/project/WiringDiagram'
import type { ComponentDrawings } from '@/components/project/WiringDiagram'
import { WiringEditor } from '@/components/project/WiringEditor'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { errorMessage } from '@/lib/projectLabels'
import { emptyDiagramText, readDiagram } from '@/lib/wokwi/diagram'

interface ProjectWiringPanelProps {
  project: Project
  drawings: ComponentDrawings
  /** The text in the editor: the saved diagram, or the unsaved draft. Empty when there is no diagram. */
  value: string
  /** True when the project has a saved diagram, whatever is in the editor. */
  hasSavedDiagram: boolean
  hasUnsavedChanges: boolean
  fromAiDraft: boolean
  disabled: boolean
  onChange: (text: string) => void
  onDiscard: () => void
  onSave: () => Promise<void>
  /** Runs one write with the project's current version. Resolves to nothing if the version was stale. */
  write: (request: (version: number) => Promise<Project>) => Promise<Project | undefined>
}

/** The wiring diagram and its diagram.json text. The page owns the draft so it survives switching tabs. */
export function ProjectWiringPanel({ project, drawings, value, hasSavedDiagram, hasUnsavedChanges, fromAiDraft, disabled, onChange, onDiscard, onSave, write }: ProjectWiringPanelProps) {
  const [error, setError] = useState('')
  const [problems, setProblems] = useState<DiagramProblem[]>([])
  const [justSaved, setJustSaved] = useState(false)
  const [editing, setEditing] = useState(false)
  const reading = useMemo(() => readDiagram(value), [value])
  const syntaxError = reading.kind === 'syntax-error' ? reading.error : null
  const removing = reading.kind === 'empty' && hasSavedDiagram

  function clearMessages() {
    setError('')
    setProblems([])
    setJustSaved(false)
  }

  async function save() {
    clearMessages()
    try {
      await onSave()
      setJustSaved(true)
    } catch (saveError) {
      setProblems(diagramProblemsFrom(saveError))
      setError(errorMessage(saveError, 'Unable to save the wiring'))
    }
  }

  return (
    <div className="space-y-4">
      {fromAiDraft && hasSavedDiagram && <AiDraftNote what="wiring" />}

      {reading.kind === 'diagram' && (
        <div className="space-y-2.5">
          {editing ? (
            <WiringEditor
              project={project}
              drawings={drawings}
              text={value}
              diagram={reading.diagram}
              disabled={disabled}
              onChange={(text) => { clearMessages(); onChange(text) }}
              onDone={() => setEditing(false)}
              write={write}
            />
          ) : (
            <>
              <Button type="button" variant="outline" onClick={() => setEditing(true)}>Edit diagram</Button>
              <WiringDiagram diagram={reading.diagram} drawings={drawings} />
            </>
          )}
        </div>
      )}
      {reading.kind === 'empty' && (
        <div className="rounded-md border border-border bg-card p-4">
          <p className="font-semibold">No wiring diagram yet</p>
          <p className="mt-1 max-w-prose text-[13.5px] text-muted-foreground">
            Diagrams use Wokwi's diagram.json format. Paste one below, or start from an empty diagram and add parts and connections.
          </p>
          <Button type="button" variant="outline" className="mt-3" onClick={() => { clearMessages(); onChange(emptyDiagramText) }}>
            Start from an empty diagram
          </Button>
        </div>
      )}
      {reading.kind === 'not-a-diagram' && (
        <p className="rounded-md border border-border bg-card p-4 text-[13.5px]" role="alert">{reading.message}</p>
      )}
      {syntaxError && (
        <p className="rounded-md border border-destructive bg-card p-4 text-[13.5px]" id="project-diagram-syntax-error" role="alert">
          <span className="font-semibold">The JSON has an error on line {syntaxError.line}, column {syntaxError.column}.</span>{' '}
          {syntaxError.message}. The diagram will show again once it is fixed.
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="project-diagram">diagram.json</Label>
        <Textarea
          id="project-diagram"
          className="max-h-[70vh] min-h-48 overflow-auto font-mono text-[12.5px] leading-relaxed whitespace-pre"
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-invalid={syntaxError !== null || problems.length > 0}
          aria-describedby={syntaxError ? 'project-diagram-syntax-error' : undefined}
          value={value}
          onChange={(event) => {
            clearMessages()
            onChange(event.currentTarget.value)
          }}
        />
      </div>

      {error && (
        <div className="text-[13px] text-destructive" role="alert">
          <p>{error}</p>
          {problems.length > 0 && (
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {problems.map((problem, index) => (
                <li key={index}>
                  {problem.path && <span className="font-mono">{problem.path}: </span>}
                  {problem.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={disabled || !hasUnsavedChanges || syntaxError !== null} onClick={() => void save()}>Save wiring</Button>
        {hasUnsavedChanges && <Button type="button" variant="outline" disabled={disabled} onClick={() => { clearMessages(); onDiscard() }}>Discard changes</Button>}
        <CopyAndDownloadButtons filename="diagram.json" text={value} mimeType="application/json" />
      </div>
      <p className="text-[13px] text-muted-foreground" role="status">
        {removing ? 'Unsaved changes. Saving will remove the diagram.' : hasUnsavedChanges ? 'Unsaved changes' : justSaved ? 'Wiring saved' : ''}
      </p>
    </div>
  )
}
