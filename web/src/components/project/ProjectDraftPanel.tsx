import type { AIDraft, ProjectDraftPreview } from '@/api/types'
import { Link } from '@tanstack/react-router'
import { Dialog } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { dialogMotion, overlayMotion } from '@/lib/motion'
import { LoadingStatus } from '@/components/LoadingStatus'
import { errorMessage } from '@/lib/projectLabels'
import { WiringDiagram } from '@/components/project/WiringDiagram'
import type { ComponentDrawings } from '@/components/project/WiringDiagram'
import { readDiagram } from '@/lib/wokwi/diagram'

interface ProjectDraftPanelProps {
  preview?: ProjectDraftPreview
  previewLoading: boolean
  previewError: unknown
  drafting: boolean
  applying: boolean
  busy: boolean
  draft: AIDraft | null
  stale: boolean
  draftError: unknown
  saveNotice: string
  currentDiagram: string
  currentFileCount: number
  drawings: ComponentDrawings
  onRetryPreview: () => void
  onDraft: () => void
  onUse: (part: 'wiring' | 'code' | 'both') => void
  onDiscard: () => void
}

export function ProjectDraftPanel({
  preview,
  previewLoading,
  previewError,
  drafting,
  applying,
  busy,
  draft,
  stale,
  draftError,
  saveNotice,
  currentDiagram,
  currentFileCount,
  drawings,
  onRetryPreview,
  onDraft,
  onUse,
  onDiscard,
}: ProjectDraftPanelProps) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay className={`fixed inset-0 z-50 bg-foreground/30 ${overlayMotion}`} />
      <Dialog.Content className={`fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-5xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-card p-4 text-card-foreground shadow-lg outline-none sm:p-5 ${dialogMotion}`}>
        <div className="flex items-center justify-between gap-3">
          <Dialog.Title className="text-base font-semibold">AI wiring and code draft</Dialog.Title>
          <Dialog.Close asChild>
            <Button type="button" variant="outline" disabled={applying}>Close</Button>
          </Dialog.Close>
        </div>
        <Dialog.Description className="sr-only">Preview what will be sent to the selected AI provider and review the generated wiring and code before saving.</Dialog.Description>

        {previewLoading && <LoadingStatus label="Checking AI setup…" className="mt-2 text-[13.5px]" />}
        {!!previewError && (
          <div className="mt-2 text-[13.5px]">
            <p className="text-destructive" role="alert">{errorMessage(previewError, 'Could not load the draft preview')}</p>
            <Button className="mt-2" type="button" variant="outline" onClick={onRetryPreview}>Try again</Button>
          </div>
        )}

        {saveNotice && <p className="mt-2 text-[13.5px] text-destructive" role="alert">{saveNotice}</p>}

        {preview && !preview.available && (
          <p className="mt-2 text-[13.5px] text-muted-foreground">
            {preview.missing_setting === 'api_key' ? 'Add an API key for the selected provider in ' : 'Choose an AI provider and add its API key in '}
            <Link className="font-semibold text-primary underline underline-offset-2" to="/settings">Settings</Link> to draft wiring and code.
          </p>
        )}

        {preview?.available && !draft && (
          <>
            <p className="mt-2 text-[13.5px]">The request will go to <span className="font-semibold">{preview.provider}</span>. Review the exact project information first.</p>
            <div className="mt-3 rounded-md border border-border bg-background p-3 text-[13.5px]">
              <dl className="grid gap-x-5 gap-y-2 sm:grid-cols-[8rem_1fr]">
                <dt className="font-semibold">Title</dt><dd className="break-words">{preview.project.title}</dd>
                <dt className="font-semibold">Description</dt><dd className="break-words">{preview.project.description || 'Empty'}</dd>
                <dt className="font-semibold">Difficulty</dt><dd>{preview.project.difficulty || 'Empty'}</dd>
                <dt className="font-semibold">Parts</dt>
                <dd>
                  {preview.project.parts.length === 0 ? 'No parts' : (
                    <ul className="space-y-1.5">
                      {preview.project.parts.map((part) => (
                        <li key={part.ref}>
                          <span className="font-mono">{part.ref}</span> · {part.name} · {part.category || 'no category'} · {part.part_number || 'no part number'} · quantity {part.quantity}
                          {part.pins && part.pins.length > 0 && <span className="wrap-anywhere"> · pins <span className="font-mono text-[12.5px]">{part.pins.join(', ')}</span></span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
              </dl>
            </div>
            <p className="mt-2 text-[12.5px] text-muted-foreground">Project notes, locations, specs, stock levels, UUIDs and existing wiring or code are not included.</p>
            <Button className="mt-3" type="button" disabled={drafting || busy || previewLoading || !!previewError} onClick={onDraft}>
              {drafting ? 'Drafting…' : 'Draft wiring and code'}
            </Button>
            {drafting && <LoadingStatus label="Drafting wiring and code…" className="mt-2" />}
            {!!draftError && (
              <div className="mt-2 text-[13.5px]">
                <p className="text-destructive" role="alert">{errorMessage(draftError, 'Could not draft wiring and code')}</p>
                <Button className="mt-2" type="button" variant="outline" onClick={onRetryPreview}>Refresh preview</Button>
              </div>
            )}
          </>
        )}

        {draft && (
          <div className="mt-3 space-y-3">
            {stale && !applying && <p className="text-[13.5px] text-destructive" role="alert">The project has changed since this draft was generated. Close this dialog and load the latest version if prompted, then discard this draft and generate a new one.</p>}
            {!!draftError && <p className="text-[13.5px] text-destructive" role="alert">{errorMessage(draftError, 'Could not use the draft')}</p>}
            {applying && <LoadingStatus label="Saving the draft…" />}
            <div className="rounded-md border border-warning bg-warning-surface px-3 py-2 text-[13.5px]">
              <p className="font-semibold">AI-generated draft. Check voltage, polarity and current limits before powering anything.</p>
              {draft.warnings.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-5">{draft.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              <DraftWiringReview current={currentDiagram} proposed={draft.diagram} drawings={drawings} />
              <DraftCodeReview currentFileCount={currentFileCount} files={draft.files} mainPath={draft.main_path} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={busy || applying || stale} onClick={() => onUse('wiring')}>Use wiring</Button>
              <Button type="button" disabled={busy || applying || stale} onClick={() => onUse('code')}>Use code</Button>
              <Button type="button" disabled={busy || applying || stale} onClick={() => onUse('both')}>Use both</Button>
              <Button type="button" variant="outline" disabled={applying} onClick={onDiscard}>Discard draft</Button>
            </div>
          </div>
        )}
      </Dialog.Content>
    </Dialog.Portal>
  )
}

function DraftWiringReview({ current, proposed, drawings }: { current: string; proposed: string; drawings: ComponentDrawings }) {
  const currentReading = readDiagram(current)
  const proposedReading = readDiagram(proposed)
  return (
    <section className="min-w-0 rounded-md border border-border p-3">
      <h3 className="text-[14px] font-semibold">Wiring</h3>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <div className="min-w-0">
          <p className="mb-1 text-[12px] font-semibold text-muted-foreground">Current</p>
          {currentReading.kind === 'diagram' ? <WiringDiagram diagram={currentReading.diagram} drawings={drawings} /> : currentReading.kind === 'empty' ? <p className="rounded bg-muted p-2 text-[12px] text-muted-foreground">No current wiring</p> : <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-[11px]">{current}</pre>}
        </div>
        <div className="min-w-0">
          <p className="mb-1 text-[12px] font-semibold text-muted-foreground">AI-generated draft</p>
          {proposedReading.kind === 'diagram' ? <WiringDiagram diagram={proposedReading.diagram} drawings={drawings} /> : <p className="rounded bg-muted p-2 text-[12px] text-destructive">Draft diagram could not be displayed</p>}
        </div>
      </div>
    </section>
  )
}

function DraftCodeReview({ currentFileCount, files, mainPath }: { currentFileCount: number; files: AIDraft['files']; mainPath: string }) {
  return (
    <section className="min-w-0 rounded-md border border-border p-3" aria-labelledby="draft-code-heading">
      <h3 className="text-[14px] font-semibold" id="draft-code-heading">Code</h3>
      <p className="mt-1 text-[12.5px] text-muted-foreground">
        {currentFileCount === 0
          ? 'This project has no code yet.'
          : `Replaces the ${currentFileCount} ${currentFileCount === 1 ? 'file' : 'files'} in this project.`}
      </p>
      <div className="mt-2 space-y-2">
        {files.map((file) => (
          <div className="min-w-0" key={file.path}>
            <h4 className="mb-1 flex items-center gap-1.5 font-mono text-[12px] font-semibold text-muted-foreground">
              {file.path}
              {file.path === mainPath && <span className="rounded-sm border border-border px-1 font-sans text-[11px] font-normal">main</span>}
            </h4>
            <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-[11px]">{file.content}</pre>
          </div>
        ))}
      </div>
    </section>
  )
}
