import { useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  componentDrawingImageUrl,
  drawComponentAsFritzingPart,
  fritzingPartImageUrl,
  getFritzingPart,
  importComponentDrawing,
  listComponentDrawings,
  removeComponentDrawing,
  searchFritzingParts,
} from '@/api/client'
import type { Component, ComponentDrawing, FritzingPart, FritzingPartDrawing } from '@/api/types'
import { LoadingStatus } from '@/components/LoadingStatus'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { errorMessage } from '@/lib/projectLabels'

/** More names than this, such as a breadboard's holes, are a count rather than a list. */
const maxListedPins = 60

interface ComponentDrawingPanelProps {
  component: Component
}

/** How the component looks on wiring diagrams: its drawing, or a way to find or import one. */
export function ComponentDrawingPanel({ component }: ComponentDrawingPanelProps) {
  const queryClient = useQueryClient()
  const drawingsQuery = useQuery({ queryKey: ['component-drawings'], queryFn: listComponentDrawings })
  const [choosing, setChoosing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const drawing = drawingsQuery.data?.find((candidate) => candidate.component_id === component.id)

  async function change(request: () => Promise<ComponentDrawing | void>) {
    setSaving(true)
    setError('')
    try {
      await request()
      await queryClient.invalidateQueries({ queryKey: ['component-drawings'] })
      // The pins are part of what an AI draft would send.
      void queryClient.invalidateQueries({ queryKey: ['project-draft-preview'] })
      setChoosing(false)
    } catch (changeError) {
      setError(errorMessage(changeError, 'Unable to change the drawing'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="mt-5 space-y-3 rounded-md border border-border bg-card p-4" aria-labelledby="component-drawing">
      <h2 id="component-drawing" className="text-sm font-semibold">Drawing</h2>
      {drawingsQuery.isPending && <LoadingStatus label="Loading drawing…" className="text-[13px]" />}
      {drawingsQuery.isError && (
        <div className="text-[13.5px]">
          <p className="text-destructive" role="alert">Could not load the drawing.</p>
          <Button type="button" variant="outline" className="mt-2" onClick={() => void drawingsQuery.refetch()}>Try again</Button>
        </div>
      )}
      {drawing && (
        <>
          <DrawingPicture drawing={drawing} src={componentDrawingImageUrl(drawing)} />
          <p className="text-[13px] text-muted-foreground">
            {drawing.source === 'library' ? `“${drawing.title}” from Fritzing, CC BY-SA 3.0.` : `“${drawing.title}”, imported from a Fritzing part file.`}{' '}
            Check the pins against your part before you wire it.
          </p>
          {!choosing && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={saving} onClick={() => setChoosing(true)}>Change drawing</Button>
              <Button type="button" variant="outline" disabled={saving} onClick={() => void change(() => removeComponentDrawing(component.id))}>Remove drawing</Button>
            </div>
          )}
        </>
      )}
      {drawingsQuery.data && !drawing && (
        <p className="text-[13.5px] text-muted-foreground">No drawing yet. Choose one to show this part, with its real pins, on wiring diagrams.</p>
      )}
      {drawingsQuery.data && (!drawing || choosing) && (
        <DrawingChooser
          component={component}
          saving={saving}
          onUse={(partId) => void change(() => drawComponentAsFritzingPart(component.id, partId))}
          onImport={(file) => void change(() => importComponentDrawing(component.id, file))}
          onCancel={drawing ? () => { setChoosing(false); setError('') } : undefined}
        />
      )}
      {saving && <LoadingStatus label="Saving drawing…" className="text-[13px]" />}
      {error && <p className="text-[13px] text-destructive" role="alert">{error}</p>}
    </section>
  )
}

interface DrawingChooserProps {
  component: Component
  saving: boolean
  onUse: (partId: string) => void
  onImport: (file: File) => void
  onCancel?: () => void
}

function DrawingChooser({ component, saving, onUse, onImport, onCancel }: DrawingChooserProps) {
  const [text, setText] = useState(component.part_number || component.name)
  // Empty until the first search, which still says whether the library is there.
  const [searched, setSearched] = useState('')
  const [chosen, setChosen] = useState<FritzingPart | null>(null)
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

  function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    // Cleared so that choosing the same file again, once it's fixed, is still a change.
    event.currentTarget.value = ''
    if (file) onImport(file)
  }

  return (
    <div className="space-y-3">
      {searchQuery.data?.library_ready === false ? (
        <p className="text-[13.5px]">
          To search Fritzing's parts, run <code className="font-mono text-[12.5px]">make fritzing-parts</code> once where Tinkerbin runs. It copies the
          whole library there, so nothing you search for leaves your machine.
        </p>
      ) : (
        <form className="flex flex-wrap items-end gap-2" role="search" onSubmit={search}>
          <div className="flex min-w-0 flex-[1_1_14rem] flex-col gap-1.5">
            <Label htmlFor="fritzing-search">Search Fritzing parts</Label>
            <Input id="fritzing-search" value={text} onChange={(event) => setText(event.currentTarget.value)} />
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
          <DrawingPicture drawing={partQuery.data} src={fritzingPartImageUrl(chosen.id)} />
          <Button type="button" disabled={saving} onClick={() => onUse(chosen.id)}>Use this drawing</Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex flex-wrap items-center gap-2 text-[13.5px]">
          Or import a .fzpz part file
          <input
            className="max-w-full rounded-sm text-[13px] file:mr-2 file:h-7 file:cursor-pointer file:rounded-md file:border file:border-border file:bg-card file:px-2.5 file:font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            type="file"
            accept=".fzpz"
            disabled={saving}
            onChange={importFile}
          />
        </label>
        {onCancel && <Button type="button" variant="outline" size="sm" disabled={saving} onClick={onCancel}>Cancel</Button>}
      </div>
    </div>
  )
}

/** A drawing with a dot on each pin, and the pins' names. */
function DrawingPicture({ drawing, src }: { drawing: FritzingPartDrawing; src: string }) {
  return (
    <div className="space-y-2">
      {/* In the dark theme the drawing gets a sheet of paper under it: it is drawn for a white page. */}
      <div className="drawing-paper w-fit max-w-full rounded-sm [.dark_&]:border [.dark_&]:border-border [.dark_&]:bg-card [.dark_&]:p-3">
        <div
          className="relative max-w-full"
          // At diagram size, but no taller than fits beside its pins.
          style={{ width: Math.min(drawing.width, 480, (360 * drawing.width) / drawing.height), aspectRatio: `${drawing.width} / ${drawing.height}` }}
        >
          <img className="absolute inset-0 size-full" src={src} alt={`Drawing of ${drawing.title}`} />
          {drawing.pins.map((pin) => (
            <span
              key={pin.name}
              className="absolute size-1.5 -translate-1/2 rounded-full border border-primary bg-card/70"
              style={{ left: `${(pin.x / drawing.width) * 100}%`, top: `${(pin.y / drawing.height) * 100}%` }}
              title={pin.name}
            />
          ))}
        </div>
      </div>
      <p className="text-[13px] wrap-anywhere">
        <span className="font-semibold">{drawing.pins.length} {drawing.pins.length === 1 ? 'pin' : 'pins'}</span>
        {drawing.pins.length <= maxListedPins && <span className="font-mono text-[12.5px]"> {drawing.pins.map((pin) => pin.name).join(', ')}</span>}
      </p>
    </div>
  )
}
