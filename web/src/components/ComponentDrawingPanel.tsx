import { useState } from 'react'
import type { ChangeEvent, FormEvent, ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Dialog } from 'radix-ui'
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
import { dialogMotion, overlayMotion } from '@/lib/motion'
import { LoadingStatus } from '@/components/LoadingStatus'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { errorMessage } from '@/lib/projectLabels'

/** More names than this, such as a breadboard's holes, are a count rather than a list. */
const maxListedPins = 60

/** How the component looks on wiring diagrams: its drawing, or a way to find or import one. */
export function ComponentDrawingPanel({ component }: { component: Component }) {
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
      shown={drawing && { drawing, source: drawing.source, src: componentDrawingImageUrl(drawing) }}
      ready={drawingsQuery.data !== undefined}
      searchText={component.part_number || component.name}
      changingLabel="Saving drawing…"
      onUse={(partId) => change(drawComponentAsFritzingPart(component.id, partId))}
      onImport={(file) => change(importComponentDrawing(component.id, file))}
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
  src: string
}

interface DrawingPanelProps {
  shown?: ShownDrawing
  /** False until it is known whether there is a drawing. */
  ready?: boolean
  /** What the part search starts with. */
  searchText: string
  changingLabel: string
  onUse: (partId: string, drawing: FritzingPartDrawing) => Promise<void>
  onImport: (file: File) => Promise<void>
  onRemove: () => Promise<void>
  children?: ReactNode
}

/** The panel itself, wherever the drawing is kept. A rejected change is shown in the panel. */
export function DrawingPanel({ shown, ready = true, searchText, changingLabel, onUse, onImport, onRemove, children }: DrawingPanelProps) {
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
              {shown.source === 'library' ? `“${shown.drawing.title}” from Fritzing, CC BY-SA 3.0.` : `“${shown.drawing.title}”, imported from a Fritzing part file.`}{' '}
              Check the pins against your part before you wire it.
            </p>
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
                  saving={saving}
                  onUse={(partId, partDrawing) => void change(() => onUse(partId, partDrawing))}
                  onImport={(file) => void change(() => onImport(file))}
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

interface DrawingChooserProps {
  searchText: string
  saving: boolean
  onUse: (partId: string, drawing: FritzingPartDrawing) => void
  onImport: (file: File) => void
}

function DrawingChooser({ searchText, saving, onUse, onImport }: DrawingChooserProps) {
  const [text, setText] = useState(searchText)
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
    </div>
  )
}

/** A drawing with a dot on each pin, on a sheet of paper that stays pale in the dark theme. */
function DrawingPicture({ drawing, src }: { drawing: FritzingPartDrawing; src: string }) {
  return (
    <div className="drawing-paper flex justify-center bg-card p-5 [--tallest:180px] md:[--tallest:300px]">
      <div
        className="relative max-w-full"
        style={{ width: `calc(var(--tallest) * ${drawing.width / drawing.height})`, aspectRatio: `${drawing.width} / ${drawing.height}` }}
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
  )
}

function PinNames({ pins }: { pins: FritzingPartDrawing['pins'] }) {
  return (
    <p className="text-[13px] wrap-anywhere">
      <span className="font-semibold">{pins.length} {pins.length === 1 ? 'pin' : 'pins'}</span>
      {pins.length <= maxListedPins && <span className="font-mono text-[12.5px]"> {pins.map((pin) => pin.name).join(', ')}</span>}
    </p>
  )
}
