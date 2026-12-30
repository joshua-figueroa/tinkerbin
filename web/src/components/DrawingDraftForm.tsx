import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createDrawingDraft, getDrawingDraftStatus, resizeDrawingDraft } from '@/api/client'
import type { FritzingDrawingDraft } from '@/api/types'
import { BackButton, DrawingPicture, FilePickerButton, PinNames } from '@/components/DrawingParts'
import { LoadingStatus } from '@/components/LoadingStatus'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { lastDrawingDraftFor, lastDrawingDraftKey } from '@/lib/lastDrawingDraft'
import type { LastDrawingDraft } from '@/lib/lastDrawingDraft'
import { appear } from '@/lib/motion'
import { errorMessage } from '@/lib/projectLabels'

const maxPhotoBytes = 4 * 1024 * 1024
const providerNames = { anthropic: 'Anthropic', openai: 'OpenAI', gemini: 'Gemini' }
const linkClass = 'underline underline-offset-4'

export interface DrawingDraftDetails {
  name: string
  manufacturer: string
  partNumber: string
}

interface DrawingDraftFormProps {
  details: DrawingDraftDetails
  saving: boolean
  replacing: boolean
  onBack: () => void
  onReviewDownload: () => void
  onCreate: (candidate: FritzingDrawingDraft) => void
  onUsePublished: (part: FritzingDrawingDraft) => void
}

/** Has the AI find a published part or draw one, then shows the result to check before it is used. */
export function DrawingDraftForm({ details, saving, replacing, onBack, onReviewDownload, onCreate, onUsePublished }: DrawingDraftFormProps) {
  const statusQuery = useQuery({ queryKey: ['drawing-draft-status'], queryFn: getDrawingDraftStatus })
  const queryClient = useQueryClient()
  // Read once: what the component is called may change while the dialog is open.
  const [forName] = useState(details.name)
  const [last] = useState(() => lastDrawingDraftFor(queryClient, forName))
  const [name, setName] = useState(last?.name ?? details.name)
  const [notes, setNotes] = useState(last?.notes ?? '')
  const [photo, setPhoto] = useState<File>()
  const [published, setPublished] = useState(last?.published)
  const [draft, setDraft] = useState(last?.draft)
  const [drawing, setDrawing] = useState<'find' | 'draw'>()
  const [error, setError] = useState('')
  const running = useRef<AbortController>(null)
  const status = statusQuery.data

  useEffect(() => {
    if (published || draft) {
      // Nothing watches this entry, and the default would drop it after five minutes.
      queryClient.setQueryDefaults(lastDrawingDraftKey, { gcTime: Infinity })
      queryClient.setQueryData<LastDrawingDraft>(lastDrawingDraftKey, { forName, name, notes, published, draft })
    } else if (lastDrawingDraftFor(queryClient, forName)) {
      queryClient.removeQueries({ queryKey: lastDrawingDraftKey })
    }
  }, [queryClient, forName, name, notes, published, draft])

  // A result that has been used is not offered again.
  function forget() {
    queryClient.removeQueries({ queryKey: lastDrawingDraftKey })
  }

  // Closing the dialog stops the request, which would otherwise go on costing money.
  useEffect(() => () => running.current?.abort(), [])

  async function draw(ignoreExisting: boolean) {
    if (!status?.available || drawing) return
    const controller = new AbortController()
    running.current = controller
    setDrawing(ignoreExisting || !status.web_research ? 'draw' : 'find')
    setError('')
    try {
      const candidate = await createDrawingDraft({
        name,
        manufacturer: details.manufacturer,
        part_number: details.partNumber,
        source_notes: notes,
        expected_provider: status.provider,
        photo_media_type: photo?.type ?? '',
        photo_base64: photo ? await encodeFile(photo) : '',
        ignore_existing: ignoreExisting,
      }, controller.signal)
      if (controller.signal.aborted) return
      if (candidate.kind === 'published') setPublished(candidate)
      else setDraft(candidate)
    } catch (drawError) {
      if (controller.signal.aborted) return
      setError(errorMessage(drawError, 'Could not draw this part'))
      void statusQuery.refetch()
    } finally {
      if (running.current === controller) setDrawing(undefined)
    }
  }

  function choosePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    if ((file.type !== 'image/jpeg' && file.type !== 'image/png') || file.size > maxPhotoBytes) {
      setError('Choose a JPEG or PNG photo up to 4 MB.')
      return
    }
    setError('')
    setPhoto(file)
  }

  if (drawing) {
    return (
      <div className={`flex flex-col items-center gap-4 py-10 text-center ${appear}`}>
        <LoadingStatus size="hero" label={drawing === 'find' ? 'Looking for the part…' : 'Drawing the part…'} />
        <p className="max-w-80 text-[13px] text-muted-foreground">This can take a few minutes. Keep this window open.</p>
        <Button type="button" variant="outline" onClick={() => running.current?.abort()}>Stop</Button>
      </div>
    )
  }

  if (draft) {
    return (
      <DraftReview
        draft={draft}
        saving={saving}
        replacing={replacing}
        onChange={setDraft}
        backLabel={published ? 'Back to the Fritzing part' : 'Back to details'}
        onBack={() => setDraft(undefined)}
        onReviewDownload={onReviewDownload}
        onUse={() => {
          forget()
          onCreate(draft)
        }}
      />
    )
  }

  if (published) {
    return (
      <PublishedPart
        part={published}
        saving={saving}
        replacing={replacing}
        error={error}
        onBack={() => {
          setError('')
          setPublished(undefined)
        }}
        onDraw={() => void draw(true)}
        onUse={() => {
          forget()
          onUsePublished(published)
        }}
      />
    )
  }

  const canResearch = status?.available && status.web_research

  return (
    <div className="space-y-4">
      <BackButton disabled={saving} onClick={onBack}>Back to part search</BackButton>
      <form className="space-y-4" aria-labelledby="draw-with-ai" onSubmit={(event) => {
        event.preventDefault()
        void draw(false)
      }}>
        <div className="space-y-1.5">
          <h3 id="draw-with-ai" className="text-sm font-semibold">Find or draw with AI</h3>
          {status?.available && !status.web_research && (
            <p className="text-[13px] text-muted-foreground">
              Tinkerbin can't search the web through {providerNames[status.provider]}, so add the pins and size to the notes, or a clear photo.
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="drawing-draft-name">Component name</Label>
          <Input id="drawing-draft-name" required maxLength={120} value={name} onChange={(event) => setName(event.currentTarget.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="drawing-draft-notes">Link or notes (optional)</Label>
          <Textarea
            id="drawing-draft-notes"
            maxLength={4000}
            rows={2}
            value={notes}
            onChange={(event) => setNotes(event.currentTarget.value)}
            placeholder={canResearch ? 'A shop page or datasheet link helps find the exact part.' : 'Pin names and where they are, and the size in mm.'}
          />
        </div>
        <div className="space-y-1.5">
          <p className="text-sm leading-none font-medium">Photo (optional)</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <FilePickerButton label={photo ? 'Change photo' : 'Choose a photo'} accept="image/jpeg,image/png" disabled={saving} onChange={choosePhoto} />
            <span className="min-w-0 text-[13px] wrap-anywhere text-muted-foreground">{photo ? photo.name : 'JPEG or PNG, up to 4 MB'}</span>
            {photo && <Button type="button" variant="ghost" size="sm" aria-label="Remove photo" onClick={() => setPhoto(undefined)}>Remove</Button>}
          </div>
        </div>
        {statusQuery.isPending && <LoadingStatus label="Checking AI provider…" className="text-[13px]" />}
        {statusQuery.isError && <p className="text-[13px] text-destructive" role="alert">{errorMessage(statusQuery.error, 'Could not check the AI provider')}</p>}
        {status && !status.available && <p className="text-[13px]">Choose an AI provider and add its key in Settings first.</p>}
        {status?.available && (
          <p className="text-[13px] text-muted-foreground">
            {status.web_research
              ? `${providerNames[status.provider]} gets these details and looks online for a Fritzing part, which Tinkerbin downloads for you to check. If there is none, it draws one. This uses more API credit than a project idea.`
              : `${providerNames[status.provider]} gets these details and draws the part for you to check.`}
          </p>
        )}
        {error && <p className="text-[13px] text-destructive" role="alert">{error}</p>}
        <Button type="submit" disabled={saving || !status?.available || name.trim() === ''}>{canResearch ? 'Find or draw' : 'Draw'}</Button>
      </form>
    </div>
  )
}

interface PublishedPartProps {
  part: FritzingDrawingDraft
  saving: boolean
  replacing: boolean
  error: string
  onBack: () => void
  onDraw: () => void
  onUse: () => void
}

function PublishedPart({ part, saving, replacing, error, onBack, onDraw, onUse }: PublishedPartProps) {
  return (
    <div className="space-y-4">
      <BackButton disabled={saving} onClick={onBack}>Back to details</BackButton>
      <div className="space-y-1.5">
        <h3 className="text-sm font-semibold">Found a Fritzing part</h3>
        {part.existing_part && (
          <p className="text-[13px]">
            From <a className={`${linkClass} wrap-anywhere`} href={part.existing_part.url} target="_blank" rel="noreferrer">{part.existing_part.title}</a>
          </p>
        )}
      </div>
      <div className="overflow-hidden rounded-md border border-border">
        <DrawingPicture drawing={part} src={`data:image/svg+xml;base64,${part.svg}`} />
      </div>
      <PinNames pins={part.pins} />
      <Findings findings={part.unconfirmed} />
      <p className="text-[13px] text-muted-foreground">Compare the picture and pins with your part before you use it.</p>
      {error && <p className="text-[13px] text-destructive" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={saving} onClick={onUse}>{replacing ? 'Replace with this part' : 'Use this part'}</Button>
        <Button type="button" variant="outline" disabled={saving} onClick={onDraw}>Draw it with AI instead</Button>
      </div>
    </div>
  )
}

function Findings({ findings }: { findings: string[] }) {
  if (findings.length === 0) return null
  return (
    <div className="space-y-1.5 text-[13px]">
      <h4 className="font-semibold">Check these on your part</h4>
      <ul className="list-disc space-y-1 pl-5">{findings.map((finding) => <li key={finding} className="wrap-anywhere">{finding}</li>)}</ul>
    </div>
  )
}

interface DraftReviewProps {
  draft: FritzingDrawingDraft
  saving: boolean
  replacing: boolean
  backLabel: string
  onChange: (draft: FritzingDrawingDraft) => void
  onBack: () => void
  onReviewDownload: () => void
  onUse: () => void
}

function DraftReview({ draft, saving, replacing, backLabel, onChange, onBack, onReviewDownload, onUse }: DraftReviewProps) {
  return (
    <div className="space-y-4">
      <BackButton disabled={saving} onClick={onBack}>{backLabel}</BackButton>
      <h3 className="text-sm font-semibold">Check the drawing</h3>
      {draft.existing_part && (
        <div className="space-y-2 rounded-md border border-border p-3 text-[13px]">
          <p>
            <span className="font-semibold">Tinkerbin couldn't download the Fritzing part it found:</span>{' '}
            <a className={`${linkClass} wrap-anywhere`} href={draft.existing_part.url} target="_blank" rel="noreferrer">{draft.existing_part.title}</a>.
            You can download it there yourself.
          </p>
          <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onReviewDownload}>Review a downloaded .fzpz</Button>
        </div>
      )}
      <div className="overflow-hidden rounded-md border border-border">
        <DrawingPicture drawing={draft} src={`data:image/svg+xml;base64,${draft.svg}`} />
      </div>
      <PinNames pins={draft.pins} />
      <DraftSize key={`${draft.width_mm}x${draft.height_mm}`} draft={draft} disabled={saving} onChange={onChange} />
      <Findings findings={draft.unconfirmed} />
      {draft.sources.length > 0 && (
        <div className="space-y-1.5 text-[13px]">
          <h4 className="font-semibold">Sources</h4>
          <ul className="space-y-1">
            {draft.sources.map((source) => (
              <li key={source.url}><a className={`${linkClass} wrap-anywhere`} href={source.url} target="_blank" rel="noreferrer">{source.title}</a></li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-[13px] text-muted-foreground">AI can be wrong about pins. Compare them with your part before you wire it.</p>
      <Button type="button" disabled={saving} onClick={onUse}>{replacing ? 'Replace drawing' : 'Use this drawing'}</Button>
    </div>
  )
}

function DraftSize({ draft, disabled, onChange }: { draft: FritzingDrawingDraft; disabled: boolean; onChange: (draft: FritzingDrawingDraft) => void }) {
  const [width, setWidth] = useState(String(draft.width_mm))
  const [height, setHeight] = useState(String(draft.height_mm))
  const [resizing, setResizing] = useState(false)
  const [error, setError] = useState('')
  const changed = Number(width) !== draft.width_mm || Number(height) !== draft.height_mm

  async function resize(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setResizing(true)
    setError('')
    try {
      const resized = await resizeDrawingDraft(draft.archive, Number(width), Number(height))
      onChange({ ...draft, ...resized, size_confirmed: true })
    } catch (resizeError) {
      setError(errorMessage(resizeError, 'Could not change the size'))
    } finally {
      setResizing(false)
    }
  }

  return (
    <form className="space-y-2" aria-label="Drawing size" onSubmit={resize}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-24 space-y-1.5">
          <Label htmlFor="drawing-draft-width">Width (mm)</Label>
          <Input id="drawing-draft-width" className="font-mono" type="number" required min={2} max={500} step="any" value={width} onChange={(event) => setWidth(event.currentTarget.value)} />
        </div>
        <div className="w-24 space-y-1.5">
          <Label htmlFor="drawing-draft-height">Height (mm)</Label>
          <Input id="drawing-draft-height" className="font-mono" type="number" required min={2} max={500} step="any" value={height} onChange={(event) => setHeight(event.currentTarget.value)} />
        </div>
        <Button type="submit" variant="outline" disabled={disabled || resizing || !changed}>Update size</Button>
      </div>
      <p className="text-[13px] text-muted-foreground">
        {draft.size_confirmed ? 'The size covers the whole picture, including any leads.' : <><span className="font-semibold text-foreground">Estimated size.</span> Measure your part, including any leads shown, and correct it here.</>}
      </p>
      {error && <p className="text-[13px] text-destructive" role="alert">{error}</p>}
    </form>
  )
}

async function encodeFile(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}
