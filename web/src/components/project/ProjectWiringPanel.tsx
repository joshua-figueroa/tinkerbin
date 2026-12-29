import { Dialog } from 'radix-ui'
import { PencilIcon } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { diagramProblemsFrom } from '@/api/client'
import type { DiagramProblem } from '@/api/client'
import type { Project } from '@/api/types'
import { AiDraftNote } from '@/components/project/AiDraftNote'
import { CopyAndDownloadButtons } from '@/components/project/CopyAndDownloadButtons'
import { WiringDiagram } from '@/components/project/WiringDiagram'
import type { ComponentDrawings } from '@/components/project/WiringDiagram'
import { EditorFullScreenProvider, LeaveFullScreenOnClose, useEditorFullScreen } from '@/components/project/EditorFullScreen'
import { WiringEditor } from '@/components/project/WiringEditor'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { errorMessage } from '@/lib/projectLabels'
import { overlayMotion } from '@/lib/motion'
import { emptyDiagramText, readDiagram } from '@/lib/wokwi/diagram'
import type { Diagram } from '@/lib/wokwi/diagram'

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

function diagramContents({ parts, wires }: Diagram): string {
  return `${parts.length} ${parts.length === 1 ? 'part' : 'parts'}, ${wires.length} ${wires.length === 1 ? 'wire' : 'wires'}`
}

const editorWindowClass = 'top-1/2 left-1/2 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-6xl -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border shadow-lg'
// Only the tools and the canvas show. The canvas takes the height the tools leave, which is two rows of them (three on a phone).
const editorFullScreenClass = 'inset-0 [&_.drawing-paper]:h-[calc(100dvh-9rem)]! sm:[&_.drawing-paper]:h-[calc(100dvh-7.25rem)]! [&_.drawing-paper~*]:hidden'

interface EditorSession {
  /** The diagram text when the editor opened, which may already have held unsaved changes. */
  textOnOpening: string
  /** True once the editor has added to the project's parts list. */
  changedPartsList: boolean
}

/** The wiring diagram and its diagram.json text. The page owns the draft so it survives switching tabs. */
export function ProjectWiringPanel({ project, drawings, value, hasSavedDiagram, hasUnsavedChanges, fromAiDraft, disabled, onChange, onDiscard, onSave, write }: ProjectWiringPanelProps) {
  const [error, setError] = useState('')
  const [problems, setProblems] = useState<DiagramProblem[]>([])
  const [justSaved, setJustSaved] = useState(false)
  // Set while the editor popup is open. Closing it can put the diagram back as it was on opening.
  const [editorSession, setEditorSession] = useState<EditorSession | null>(null)
  const editorFullScreen = useEditorFullScreen()
  const fullScreen = editorFullScreen.fullScreen
  const [confirmingClose, setConfirmingClose] = useState(false)
  const editorArea = useRef<HTMLDivElement>(null)
  const reading = useMemo(() => readDiagram(value), [value])
  const syntaxError = reading.kind === 'syntax-error' ? reading.error : null
  const removing = reading.kind === 'empty' && hasSavedDiagram

  function clearMessages() {
    setError('')
    setProblems([])
    setJustSaved(false)
  }

  /** Resolves to false when the save failed with something to show beside the Save button. */
  async function save(): Promise<boolean> {
    clearMessages()
    try {
      await onSave()
      setJustSaved(true)
      return true
    } catch (saveError) {
      setProblems(diagramProblemsFrom(saveError))
      setError(errorMessage(saveError, 'Unable to save the wiring'))
      return false
    }
  }

  const changedInEditor = editorSession !== null && value !== editorSession.textOnOpening

  function closeEditor() {
    setEditorSession(null)
    setConfirmingClose(false)
  }

  /** Close, Escape or a click outside the editor. Changes made in it are asked about first. */
  function requestCloseEditor() {
    if (disabled) return
    if (changedInEditor) setConfirmingClose(true)
    else closeEditor()
  }

  async function saveAndCloseEditor() {
    setConfirmingClose(false)
    // A save refused because the project changed elsewhere closes the editor too: the changes
    // stay on the page as unsaved, under the notice that says what to do about them.
    if (await save()) closeEditor()
  }

  function discardAndCloseEditor() {
    clearMessages()
    if (editorSession) onChange(editorSession.textOnOpening)
    closeEditor()
  }

  /** Notes when the editor changes the parts list, which is saved at once and outlives a discard. */
  async function writeFromEditor(request: (version: number) => Promise<Project>) {
    const updated = await write(request)
    if (updated) setEditorSession((session) => session && { ...session, changedPartsList: true })
    return updated
  }

  const saveProblems = error && (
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
  )

  return (
    <div className="space-y-6">
      {fromAiDraft && hasSavedDiagram && <AiDraftNote what="wiring" />}

      {reading.kind === 'diagram' && (
        // The header sits flush on the diagram's frame, like the Files header on the code panel.
        <div className="[&>div>.drawing-paper]:rounded-t-none">
          <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-t-md border border-b-0 border-border bg-header py-1.5 pr-2 pl-3">
            <p className="text-[13px] font-semibold text-muted-foreground">
              Diagram
              <span className="ml-2.5 font-mono text-[12px] font-normal tracking-[-0.01em]">{diagramContents(reading.diagram)}</span>
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => { clearMessages(); setEditorSession({ textOnOpening: value, changedPartsList: false }) }}
            >
              <PencilIcon />
              Edit diagram
            </Button>
          </div>
          <WiringDiagram diagram={reading.diagram} drawings={drawings} />
        </div>
      )}
      {reading.kind === 'diagram' && (
        <Dialog.Root open={editorSession !== null} onOpenChange={(open) => { if (!open) requestCloseEditor() }}>
          <Dialog.Portal>
            <Dialog.Overlay className={`fixed inset-0 z-50 bg-foreground/30 ${overlayMotion}`} />
            <Dialog.Content
              className={`fixed z-50 flex flex-col overflow-hidden bg-background text-foreground outline-none ${fullScreen ? editorFullScreenClass : editorWindowClass} ${overlayMotion}`}
              // Inside the canvas area, Escape belongs to the editor: it gives up on a wire or a
              // selection before it asks to close.
              onEscapeKeyDown={(event) => {
                if (event.target instanceof Node && editorArea.current?.contains(event.target)) event.preventDefault()
              }}
            >
              <div className={`flex flex-wrap items-center gap-2 border-b border-border bg-card px-4 py-3 ${fullScreen ? 'hidden' : ''}`}>
                <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
                  <Dialog.Title className="text-base font-semibold">Edit wiring diagram</Dialog.Title>
                  <p className="text-[13px] text-muted-foreground" role="status">{hasUnsavedChanges ? 'Unsaved changes' : ''}</p>
                </div>
                <Button type="button" disabled={disabled || !hasUnsavedChanges} onClick={() => void saveAndCloseEditor()}>Save wiring</Button>
                <Button type="button" variant="outline" disabled={disabled} onClick={requestCloseEditor}>Close</Button>
              </div>
              <Dialog.Description className="sr-only">
                Move parts, join pins and add parts to the wiring diagram. Saving closes this editor.
              </Dialog.Description>
              <div ref={editorArea} className={`min-h-0 space-y-3 overflow-y-auto ${fullScreen ? 'p-3' : 'p-4'}`}>
                {saveProblems}
                <EditorFullScreenProvider value={editorFullScreen}>
                  <LeaveFullScreenOnClose />
                  <WiringEditor
                    project={project}
                    drawings={drawings}
                    text={value}
                    diagram={reading.diagram}
                    disabled={disabled}
                    onChange={(text) => { clearMessages(); onChange(text) }}
                    onClose={requestCloseEditor}
                    write={writeFromEditor}
                  />
                </EditorFullScreenProvider>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
      <AlertDialog open={confirmingClose} onOpenChange={setConfirmingClose}>
        <AlertDialogContent className="w-[calc(100%-2rem)] sm:max-w-md!">
          <AlertDialogHeader className="place-items-start text-left">
            <AlertDialogTitle className="font-bold font-stretch-[108%]">Save your changes to the diagram?</AlertDialogTitle>
            <AlertDialogDescription>
              Discarding puts the diagram back as it was when you opened the editor.
              {editorSession?.changedPartsList && ' Parts you added to the project\'s parts list stay there either way.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="bg-transparent">
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={discardAndCloseEditor}>Discard changes</AlertDialogAction>
            <AlertDialogAction onClick={() => void saveAndCloseEditor()}>Save wiring</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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

      {saveProblems}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={disabled || !hasUnsavedChanges || syntaxError !== null} onClick={() => void save()}>Save wiring</Button>
        {hasUnsavedChanges && <Button type="button" variant="outline" className="animate-appear" disabled={disabled} onClick={() => { clearMessages(); onDiscard() }}>Discard changes</Button>}
        <CopyAndDownloadButtons filename="diagram.json" text={value} mimeType="application/json" />
      </div>
      <p className="text-[13px] text-muted-foreground" role="status">
        {removing ? 'Unsaved changes. Saving will remove the diagram.' : hasUnsavedChanges ? 'Unsaved changes' : justSaved ? 'Wiring saved' : ''}
      </p>
    </div>
  )
}
