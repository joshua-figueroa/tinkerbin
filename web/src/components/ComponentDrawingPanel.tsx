import { useState } from 'react'
import type { ChangeEvent, FormEvent, ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Dialog } from 'radix-ui'
import {
  componentDrawingImageUrl,
  applyCustomDrawing,
  applyUploadedPartFile,
  drawComponentAsFritzingPart,
  fritzingPartImageUrl,
  getFritzingPart,
  importComponentDrawing,
  listComponentDrawings,
  removeComponentDrawing,
  searchFritzingParts,
  previewFritzingPartFile,
} from '@/api/client'
import type { Component, ComponentDrawing, FritzingDrawingDraft, FritzingPart, FritzingPartDrawing, FritzingPartFile } from '@/api/types'
import { hasLastDrawingDraft } from '@/lib/lastDrawingDraft'
import { useWorkshop } from '@/api/workshopState'
import { dialogMotion, overlayMotion } from '@/lib/motion'
import { DrawingDraftForm } from '@/components/DrawingDraftForm'
import type { DrawingDraftDetails } from '@/components/DrawingDraftForm'
import { BackButton, DrawingPicture, FilePickerButton, PinNames } from '@/components/DrawingParts'
import { LoadingStatus } from '@/components/LoadingStatus'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { errorMessage } from '@/lib/projectLabels'

/** How the component looks on wiring diagrams: its drawing, or a way to find or import one. */
export function ComponentDrawingPanel({ component, details: currentDetails }: { component: Component; details?: DrawingDraftDetails }) {
  const queryClient = useQueryClient()
  const drawingsQuery = useQuery({ queryKey: ['component-drawings'], queryFn: listComponentDrawings })
  const drawing = drawingsQuery.data?.find((candidate) => candidate.component_id === component.id)

  async function change(request: Promise<ComponentDrawing | void>) {
    await request
    await queryClient.invalidateQueries({ queryKey: ['component-drawings'] })
    // The pins are part of what an AI draft would send.
    void queryClient.invalidateQueries({ queryKey: ['project-draft-preview'] })
  }

  return (
    <DrawingPanel
      shown={drawing && { drawing, source: drawing.source, sourceNotes: drawing.source_notes, src: componentDrawingImageUrl(drawing) }}
      ready={drawingsQuery.data !== undefined}
      searchText={component.part_number || component.name}
      details={currentDetails ?? { name: component.name, manufacturer: component.manufacturer, partNumber: component.part_number }}
      changingLabel="Saving drawing…"
      onUse={(partId) => change(drawComponentAsFritzingPart(component.id, partId))}
      onImport={(file, review) => change(review
        ? applyUploadedPartFile(component.id, file, review.notes)
        : importComponentDrawing(component.id, file))}
      onCreate={(candidate) => change(applyCustomDrawing(component.id, candidate.archive, candidate.source_notes))}
      onRemove={() => change(removeComponentDrawing(component.id))}
    >
      {drawingsQuery.isPending && <LoadingStatus label="Loading drawing…" className="text-[13px]" />}
      {drawingsQuery.isError && (
        <div className="text-[13.5px]">
          <p className="text-destructive" role="alert">Could not load the drawing.</p>
          <Button type="button" variant="outline" className="mt-2" onClick={() => void drawingsQuery.refetch()}>Try again</Button>
        </div>
      )}
    </DrawingPanel>
  )
}

export interface ShownDrawing {
  drawing: FritzingPartDrawing
  source: ComponentDrawing['source']
  sourceNotes?: string
  src: string
}

export interface ReviewedPartFile {
  notes: string
  drawing: FritzingPartFile
}

interface DrawingPanelProps {
  shown?: ShownDrawing
  /** False until it is known whether there is a drawing. */
  ready?: boolean
  /** What the part search starts with. */
  searchText: string
  details: DrawingDraftDetails
  changingLabel: string
  onUse: (partId: string, drawing: FritzingPartDrawing) => Promise<void>
  onImport: (file: File, review?: ReviewedPartFile) => Promise<void>
  onCreate: (candidate: FritzingDrawingDraft) => Promise<void>
  onRemove: () => Promise<void>
  children?: ReactNode
}

/** The panel itself, wherever the drawing is kept. A rejected change is shown in the panel. */
export function DrawingPanel({ shown, ready = true, searchText, details, changingLabel, onUse, onImport, onCreate, onRemove, children }: DrawingPanelProps) {
  const [choosing, setChoosing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function change(request: () => Promise<void>) {
    setSaving(true)
    setError('')
    try {
      await request()
      setChoosing(false)
    } catch (changeError) {
      setError(errorMessage(changeError, 'Unable to change the drawing'))
    } finally {
      setSaving(false)
    }
  }

  function openChooser(open: boolean) {
    if (saving) return
    setError('')
    setChoosing(open)
  }

  const progress = (
    <>
      {saving && <LoadingStatus label={changingLabel} className="text-[13px]" />}
      {error && <p className="text-[13px] text-destructive" role="alert">{error}</p>}
    </>
  )

  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card" aria-labelledby="component-drawing">
      <h2 id="component-drawing" className="sr-only">Drawing</h2>
      {shown && <DrawingPicture drawing={shown.drawing} src={shown.src} />}
      <div className={shown ? 'space-y-3 border-t border-row px-4 py-3.5' : 'space-y-3 px-4 py-8 text-center'}>
        {children}
        {shown && (
          <>
            <PinNames pins={shown.drawing.pins} />
            <p className="text-[13px] text-muted-foreground">
              {shown.source === 'library'
                ? `“${shown.drawing.title}” from Fritzing, CC BY-SA 3.0.`
                : shown.source === 'generated'
                  ? `“${shown.drawing.title}”, drawn by AI.`
                  : `“${shown.drawing.title}”, imported from a Fritzing part file.`}{' '}
              Check the exact variant and pins against your part before you wire it.
            </p>
            {shown.sourceNotes && (
              <details className="text-[13px]">
                <summary className="cursor-pointer font-semibold">Sources and notes</summary>
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-2.5 font-sans text-muted-foreground">{shown.sourceNotes}</pre>
              </details>
            )}
          </>
        )}
        {ready && !shown && (
          <p className="mx-auto max-w-72 text-[13.5px] text-muted-foreground">No drawing yet. Choose one to show this part, with its real pins, on wiring diagrams.</p>
        )}
        {ready && (
          <Dialog.Root open={choosing} onOpenChange={openChooser}>
            <div className={shown ? 'flex flex-wrap gap-2' : undefined}>
              <Dialog.Trigger asChild>
                <Button type="button" variant="outline" disabled={saving}>{shown ? 'Change drawing' : 'Choose a drawing'}</Button>
              </Dialog.Trigger>
              {shown && (
                <Button type="button" variant="ghost" disabled={saving} onClick={() => void change(onRemove)}>Remove drawing</Button>
              )}
            </div>
            <Dialog.Portal>
              <Dialog.Overlay className={`fixed inset-0 z-50 bg-foreground/30 ${overlayMotion}`} />
              <Dialog.Content
                className={`fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-lg border border-border bg-card p-4 text-card-foreground shadow-lg outline-none sm:p-5 ${dialogMotion}`}
                aria-describedby={undefined}
              >
                <div className="flex items-center justify-between gap-3">
                  <Dialog.Title className="text-base font-semibold">{shown ? 'Change drawing' : 'Choose a drawing'}</Dialog.Title>
                  <Dialog.Close asChild>
                    <Button type="button" variant="outline" size="sm" disabled={saving}>Close</Button>
                  </Dialog.Close>
                </div>
                <DrawingChooser
                  searchText={searchText}
                  details={details}
                  saving={saving}
                  replacing={shown !== undefined}
                  onUse={(partId, partDrawing) => void change(() => onUse(partId, partDrawing))}
                  onImport={(file, review) => void change(() => onImport(file, review))}
                  onCreate={(candidate) => void change(() => onCreate(candidate))}
                />
                {progress}
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        )}
        {!choosing && progress}
      </div>
    </section>
  )
}

function partFile(part: FritzingDrawingDraft): File {
  const bytes = Uint8Array.from(atob(part.archive), (character) => character.charCodeAt(0))
  return new File([bytes], 'part.fzpz')
}

interface DrawingChooserProps {
  searchText: string
  details: DrawingDraftDetails
  saving: boolean
  replacing: boolean
  onUse: (partId: string, drawing: FritzingPartDrawing) => void
  onImport: (file: File, review?: ReviewedPartFile) => void
  onCreate: (candidate: FritzingDrawingDraft) => void
}

function DrawingChooser({ searchText, details, saving, replacing, onUse, onImport, onCreate }: DrawingChooserProps) {
  const [text, setText] = useState(searchText)
  // Empty until the first search, which still says whether the library is there.
  const [searched, setSearched] = useState('')
  const [chosen, setChosen] = useState<FritzingPart | null>(null)
  const queryClient = useQueryClient()
  // Reopens on a result that was left behind when the dialog closed.
  const hosted = useWorkshop()?.mode === 'hosted'
  const [mode, setMode] = useState<'picker' | 'draft' | 'download'>(() => !hosted && hasLastDrawingDraft(queryClient, details.name) ? 'draft' : 'picker')
  const [uploaded, setUploaded] = useState<{ file: File; drawing: FritzingPartFile }>()
  const [uploadNotes, setUploadNotes] = useState('')
  const [uploadVerified, setUploadVerified] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const searchQuery = useQuery({ queryKey: ['fritzing-parts', searched], queryFn: () => searchFritzingParts(searched) })
  const partQuery = useQuery({
    queryKey: ['fritzing-part', chosen?.id],
    queryFn: () => getFritzingPart(chosen?.id ?? ''),
    enabled: chosen !== null,
    retry: false,
  })

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setChosen(null)
    setSearched(text.trim())
  }

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    // Cleared so that choosing the same file again, once it's fixed, is still a change.
    event.currentTarget.value = ''
    if (!file) return
    if (mode === 'picker') {
      onImport(file)
      return
    }
    setUploading(true)
    setUploadError('')
    setUploaded(undefined)
    try {
      const drawing = await previewFritzingPartFile(file)
      setUploaded({ file, drawing })
      setUploadNotes('')
      setUploadVerified(false)
    } catch (error) {
      setUploadError(errorMessage(error, 'Could not read this Fritzing part file'))
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="space-y-3">
      {/* Stays mounted during a download review, so going back still has the finished drawing. */}
      {mode !== 'picker' && (
        <div hidden={mode !== 'draft'}>
          <DrawingDraftForm
            details={details}
            saving={saving}
            replacing={replacing}
            onBack={() => setMode('picker')}
            onReviewDownload={() => {
              setUploaded(undefined)
              setUploadError('')
              setMode('download')
            }}
            onCreate={onCreate}
            onUsePublished={(part) => onImport(partFile(part), { notes: part.source_notes, drawing: part })}
          />
        </div>
      )}
      {mode === 'picker' && (
        <>
          {searchQuery.data?.library_ready === false ? (
            <p className="text-[13.5px]">
              {hosted ? 'The Fritzing library is unavailable here. You can import a .fzpz part file.' : <>To search Fritzing's parts, run <code className="font-mono text-[12.5px]">make fritzing-parts</code> once where Tinkerbin runs. It copies the
              whole library there, so nothing you search for leaves your machine.</>}
            </p>
          ) : (
            <form className="flex flex-wrap items-end gap-2" role="search" onSubmit={search}>
              <div className="flex min-w-0 flex-[1_1_14rem] flex-col gap-1.5">
                <Label htmlFor="fritzing-search">Search Fritzing parts</Label>
                <Input id="fritzing-search" autoFocus value={text} onChange={(event) => setText(event.currentTarget.value)} />
              </div>
              <Button type="submit" disabled={text.trim() === ''}>Search</Button>
            </form>
          )}
          {searchQuery.isFetching && <LoadingStatus label="Searching parts…" className="text-[13px]" />}
          {searchQuery.isError && <p className="text-[13px] text-destructive" role="alert">{errorMessage(searchQuery.error, 'Could not search the parts')}</p>}
          {searched !== '' && searchQuery.data?.library_ready && (
            searchQuery.data.parts.length === 0 ? (
              <p className="text-[13.5px] text-muted-foreground">No parts match “{searched}”. Try fewer or more general words.</p>
            ) : (
              <ul className="max-h-64 overflow-y-auto rounded-md border border-border" aria-label="Matching parts">
                {searchQuery.data.parts.map((part) => (
                  <li key={part.id} className="border-b border-row last:border-b-0">
                    <button
                      type="button"
                      className="flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left text-[13.5px] outline-none hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary aria-pressed:bg-muted aria-pressed:font-semibold"
                      aria-pressed={chosen?.id === part.id}
                      onClick={() => setChosen(part)}
                    >
                      <span className="min-w-0 wrap-anywhere">{part.title}</span>{' '}
                      <span className="shrink-0 font-mono text-[12.5px] font-normal text-muted-foreground">{part.pin_count} {part.pin_count === 1 ? 'pin' : 'pins'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )
          )}
          {chosen && partQuery.isPending && <LoadingStatus label="Loading part…" className="text-[13px]" />}
          {chosen && partQuery.isError && <p className="text-[13px] text-destructive" role="alert">{errorMessage(partQuery.error, 'Could not load this part')}</p>}
          {chosen && partQuery.data && (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-md border border-border">
                <DrawingPicture drawing={partQuery.data} src={fritzingPartImageUrl(chosen.id)} />
              </div>
              <PinNames pins={partQuery.data.pins} />
              <Button type="button" disabled={saving} onClick={() => onUse(chosen.id, partQuery.data)}>Use this drawing</Button>
            </div>
          )}
        </>
      )}
      {mode === 'download' && (
        <>
          <BackButton disabled={saving || uploading} onClick={() => setMode('draft')}>Back to AI drawing</BackButton>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">Review a downloaded part file</h3>
            <FilePickerButton label={uploaded ? 'Choose another .fzpz file' : 'Choose a .fzpz file'} accept=".fzpz" disabled={saving || uploading} onChange={importFile} />
          </div>
          {uploading && <LoadingStatus label="Reading part file…" className="text-[13px]" />}
          {uploadError && <p className="text-[13px] text-destructive" role="alert">{uploadError}</p>}
          {uploaded && (
            <div className="space-y-3 rounded-md border border-border p-3">
              <h4 className="text-[13.5px] font-semibold">{uploaded.drawing.title}</h4>
              <div className="overflow-hidden rounded-md border border-border">
                <DrawingPicture drawing={uploaded.drawing} src={`data:image/svg+xml;base64,${uploaded.drawing.svg}`} />
              </div>
              <PinNames pins={uploaded.drawing.pins} />
              <p className="text-[13px] text-muted-foreground">Check the exact variant, pin labels, source license, and attribution before using this part file.</p>
              <div className="space-y-1.5">
                <Label htmlFor="uploaded-drawing-sources">Source, license, and attribution notes</Label>
                <Textarea id="uploaded-drawing-sources" maxLength={8000} rows={3} value={uploadNotes} onChange={(event) => { setUploadNotes(event.currentTarget.value); setUploadVerified(false) }} placeholder="Add the source URL, license, and required attribution." />
              </div>
              <label className="flex items-start gap-2 text-[13px]">
                <input className="mt-0.5 size-4 accent-primary" type="checkbox" checked={uploadVerified} onChange={(event) => setUploadVerified(event.currentTarget.checked)} />
                <span>I checked this exact hardware variant, pin mapping, and the source and license details above.</span>
              </label>
              <Button type="button" disabled={saving || !uploadVerified || uploadNotes.trim() === ''} onClick={() => onImport(uploaded.file, { notes: uploadNotes, drawing: uploaded.drawing })}>{replacing ? 'Replace drawing' : 'Use this drawing'}</Button>
            </div>
          )}
        </>
      )}
      {mode === 'picker' && (
        <div className="space-y-2.5 border-t border-row pt-4">
          <p className="text-[13.5px] text-muted-foreground">Can't find the right part?</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <FilePickerButton label="Import a .fzpz file" accept=".fzpz" disabled={saving} onChange={importFile} />
            {!hosted && <Button type="button" variant="outline" disabled={saving} onClick={() => setMode('draft')}>Find or draw with AI</Button>}
          </div>
        </div>
      )}
    </div>
  )
}
