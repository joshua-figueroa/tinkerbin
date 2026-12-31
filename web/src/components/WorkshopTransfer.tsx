import { useRef, useState } from 'react'
import type { ChangeEvent, ReactNode } from 'react'
import { ChevronDownIcon } from 'lucide-react'
import { ApiError } from '@/api/client'
import { applyTransfer, matchesDestination, previewTransfer, saveWorkshopCopy, startWorkshop, workshopCookieAvailable } from '@/api/workshop'
import type { WorkshopPreview } from '@/api/workshop'
import { latestCopyMarker, useWorkshop } from '@/api/workshopState'
import type { CopyMarker, Workshop } from '@/api/workshopState'
import { CategoryBand } from '@/components/CategoryBand'
import { LoadingStatus } from '@/components/LoadingStatus'
import { PageTitle } from '@/components/PageTitle'
import { ThemeSwitcher } from '@/components/ThemeSwitcher'
import { TinkerbinLogo } from '@/components/TinkerbinLogo'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { workshopDrafts } from '@/lib/workshopDrafts'

const sourceDefault = 'https://github.com/joshua-figueroa/tinkerbin'
const panelClass = 'rounded-md border border-border bg-card p-4 sm:p-5'
const monoClass = 'font-mono text-[12.5px] tracking-[-0.01em]'
const linkClass = 'rounded-sm font-semibold text-primary underline underline-offset-4 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const dialogClass = 'max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto data-[size=default]:sm:max-w-md'

const dateAndTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const dateOnly = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const oneDay = 24 * 60 * 60 * 1000

/** The day a hosted workshop expires, with the time once it is less than a day away. */
function expiry(expiresAt: string) {
  const expires = new Date(expiresAt)
  const left = expires.getTime() - Date.now()
  return { soon: left < 3 * oneDay, text: (left < oneDay ? dateAndTime : dateOnly).format(expires) }
}

function runYourOwnUrl(workshop: Workshop | undefined) {
  return `${workshop?.source_url ?? sourceDefault}#run-it`
}

function problemText(problem: unknown) {
  if (problem instanceof ApiError) return problem.message
  if (problem instanceof DOMException && problem.name === 'AbortError') return 'The workshop changed before this finished. Try again.'
  if (problem instanceof TypeError) return 'Could not reach Tinkerbin. Check your connection and try again.'
  return problem instanceof Error && problem.message ? problem.message : 'That did not work. Try again.'
}

type TransferAction = { kind: 'save' } | { kind: 'open'; file: File } | { kind: 'clear' }
type Busy = '' | 'start' | 'save' | 'check' | 'drafts' | 'save-first' | 'apply'
interface Preview { result: WorkshopPreview; file?: File }

/**
 * Starting a workshop, saving a copy, opening one and starting empty, with the dialogs that confirm
 * them. Render `fileInput` and `dialogs` anywhere on the surface that offers the actions.
 */
function useWorkshopTransfer(onOpen?: () => void) {
  const workshop = useWorkshop()
  const picker = useRef<HTMLInputElement>(null)
  const busyLock = useRef(false)
  const [busy, setBusy] = useState<Busy>('')
  const [error, setError] = useState('')
  const [justSaved, setJustSaved] = useState(false)
  const [unsavedAction, setUnsavedAction] = useState<TransferAction>()
  const [preview, setPreview] = useState<Preview>()
  const [saveFirst, setSaveFirst] = useState(false)
  const [savedForConfirmation, setSavedForConfirmation] = useState(false)
  // Kept so the dialog still has its contents while it fades out.
  const lastPreview = useRef<Preview | undefined>(undefined)
  if (preview) lastPreview.current = preview
  const shownPreview = preview ?? lastPreview.current

  const hosted = workshop?.mode === 'hosted'
  const active = workshop?.active === true
  const blocked = hosted && !workshopCookieAvailable()
  const marker = latestCopyMarker(workshop?.id)
  const lastCopy = marker?.generation === workshop?.generation ? marker : undefined
  const working = busy !== ''

  async function perform(kind: Busy, work: () => Promise<void>) {
    if (busyLock.current) return
    busyLock.current = true
    setBusy(kind)
    setError('')
    setJustSaved(false)
    try {
      await work()
    } catch (problem) {
      setError(problemText(problem))
      if (problem instanceof ApiError && (problem.code === 'workshop_changed' || problem.code === 'workshop_unavailable')) setPreview(undefined)
    } finally {
      busyLock.current = false
      setBusy('')
    }
  }

  async function transfer(action: TransferAction) {
    if (action.kind === 'save') {
      await saveWorkshopCopy()
      setJustSaved(true)
      return
    }
    const file = action.kind === 'open' ? action.file : undefined
    const result = await previewTransfer(file)
    setSaveFirst(false)
    setSavedForConfirmation(false)
    setPreview({ result, file })
  }

  function begin(action: TransferAction) {
    if (workshopDrafts().length > 0) {
      setError('')
      setUnsavedAction(action)
      return
    }
    void perform(action.kind === 'save' ? 'save' : 'check', () => transfer(action))
  }

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file) begin({ kind: 'open', file })
  }

  function resolveDrafts(save: boolean) {
    if (!unsavedAction) return
    void perform('drafts', async () => {
      const drafts = workshopDrafts()
      if (save) {
        for (const draft of drafts) await draft.save?.()
      } else {
        for (const draft of drafts) draft.discard()
      }
      setUnsavedAction(undefined)
      await transfer(unsavedAction)
    })
  }

  function confirm() {
    if (!preview) return
    if (!matchesDestination(workshop, preview.result.workshop)) {
      setPreview(undefined)
      setError('The workshop has changed since you started. Try again.')
      return
    }
    void perform('apply', async () => {
      await applyTransfer(preview.result, preview.file)
      setPreview(undefined)
      onOpen?.()
    })
  }

  const draftsCanBeSaved = workshopDrafts().every((draft) => draft.save)
  const replacing = shownPreview?.result.workshop.active === true
  const summary = shownPreview?.result.summary
  const confirmLabel = !replacing ? 'Open workshop' : shownPreview?.file ? 'Replace workshop' : 'Start empty'

  const dialogs = (
    <>
      <AlertDialog open={unsavedAction !== undefined} onOpenChange={(open) => { if (!open && !working) setUnsavedAction(undefined) }}>
        <AlertDialogContent className={dialogClass}>
          <AlertDialogHeader className="place-items-start text-left">
            <AlertDialogTitle className="font-bold font-stretch-[108%]">You have unsaved changes</AlertDialogTitle>
            <AlertDialogDescription>
              {draftsCanBeSaved
                ? 'Save the changes on this page so they are included, or discard them, before you continue.'
                : 'The changes on this page can’t be saved from here. Discard them to continue, or go back and save them yourself.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
          <AlertDialogFooter className="bg-transparent sm:flex-wrap">
            <AlertDialogCancel disabled={working}>Go back</AlertDialogCancel>
            <Button type="button" variant={draftsCanBeSaved ? 'outline' : 'destructive'} disabled={working} onClick={() => resolveDrafts(false)}>
              Discard changes
            </Button>
            {draftsCanBeSaved && (
              <Button type="button" disabled={working} onClick={() => resolveDrafts(true)}>
                {busy === 'drafts' ? <LoadingStatus label="Saving…" size="inline" instead="Save and continue" /> : 'Save and continue'}
              </Button>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={preview !== undefined} onOpenChange={(open) => { if (!open && !working) setPreview(undefined) }}>
        <AlertDialogContent className={dialogClass}>
          <AlertDialogHeader className="place-items-start text-left">
            <AlertDialogTitle className="font-bold font-stretch-[108%]">
              {!replacing ? 'Open this saved copy?' : shownPreview?.file ? 'Replace your workshop with this copy?' : 'Start with an empty workshop?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {!replacing
                ? 'It opens as a new workshop in this browser.'
                : shownPreview?.file
                  ? 'Everything in your workshop now is removed: parts, drawings, projects and idea history. The copy takes its place. You can’t undo this.'
                  : 'This removes every part, drawing, project and idea in your workshop, including anything you added. You can’t undo this.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {summary && (
            <dl className="divide-y divide-row border-y border-row text-sm">
              {shownPreview?.file && <SummaryRow label="File" value={shownPreview.file.name} />}
              <SummaryRow label="Saved" value={dateAndTime.format(new Date(summary.exported_at))} />
              <SummaryRow label="Components" value={summary.components} />
              <SummaryRow label="Drawings" value={summary.drawings} />
              <SummaryRow label="Projects" value={summary.projects} />
              <SummaryRow label="Ideas" value={summary.ideas} />
            </dl>
          )}
          {replacing && (
            <div className="space-y-2.5">
              <label className="flex items-start gap-2 text-sm">
                <input
                  className="mt-0.5 size-4 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  type="checkbox"
                  checked={saveFirst}
                  disabled={working}
                  onChange={(event) => setSaveFirst(event.currentTarget.checked)}
                />
                <span>Save current workshop first</span>
              </label>
              {saveFirst && !savedForConfirmation && shownPreview && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={working}
                  onClick={() => void perform('save-first', async () => {
                    await saveWorkshopCopy(shownPreview.result.workshop)
                    setSavedForConfirmation(true)
                  })}
                >
                  {busy === 'save-first' ? <LoadingStatus label="Saving…" size="inline" instead="Download current workshop" /> : 'Download current workshop'}
                </Button>
              )}
              {saveFirst && savedForConfirmation && (
                <p role="status" className="text-[13px] text-muted-foreground">Copy downloaded. Check that it is in your downloads folder before you continue.</p>
              )}
            </div>
          )}
          {!replacing && blocked && <p className="text-[13px] text-muted-foreground">{locksUnavailable}</p>}
          {error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
          <AlertDialogFooter className="bg-transparent">
            <AlertDialogCancel disabled={working}>{replacing ? 'Keep my workshop' : 'Cancel'}</AlertDialogCancel>
            <Button
              type="button"
              variant={replacing ? 'destructive' : 'default'}
              disabled={working || (saveFirst && !savedForConfirmation) || (blocked && !replacing)}
              onClick={confirm}
            >
              {busy === 'apply'
                ? <LoadingStatus label={shownPreview?.file ? 'Opening…' : 'Clearing…'} size="inline" instead={confirmLabel} />
                : confirmLabel}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )

  const fileInput = (
    <input
      ref={picker}
      hidden
      type="file"
      accept=".tinkerbin,application/vnd.tinkerbin.workshop+json"
      aria-label="Choose a saved Tinkerbin workshop"
      onChange={pick}
    />
  )

  return {
    workshop,
    hosted,
    active,
    blocked,
    busy,
    working,
    // While a dialog is open it shows the error itself.
    error: preview || unsavedAction ? '' : error,
    justSaved,
    lastCopy,
    changedSinceCopy: lastCopy !== undefined && workshop !== undefined && lastCopy.revision !== workshop.revision,
    start: () => void perform('start', async () => { await startWorkshop(); onOpen?.() }),
    save: () => begin({ kind: 'save' }),
    chooseFile: () => picker.current?.click(),
    startEmpty: () => begin({ kind: 'clear' }),
    fileInput,
    dialogs,
  }
}

const locksUnavailable = 'This browser can’t keep a workshop in step across tabs, so it can’t start one. Use a current version of Firefox, Chrome, Edge or Safari.'

function SummaryRow({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className="flex-none text-muted-foreground">{label}</dt>
      <dd className={`min-w-0 truncate ${monoClass}`} title={typeof value === 'string' ? value : undefined}>{value}</dd>
    </div>
  )
}

function SaveCopyLabel({ saving }: { saving: boolean }) {
  return saving ? <LoadingStatus label="Saving…" size="inline" instead="Save a copy" /> : 'Save a copy'
}

function CopyStatus({ lastCopy, changed }: { lastCopy: CopyMarker | undefined; changed: boolean }) {
  if (!lastCopy) return <span className="text-muted-foreground">No copy saved on this browser</span>
  const saved = dateAndTime.format(new Date(lastCopy.date))
  if (changed) return <span className="font-medium" title={`Last copy ${saved}`}>Changes since your last copy</span>
  return <span className="text-muted-foreground">Copy saved <time dateTime={lastCopy.date} className={monoClass}>{saved}</time></span>
}

/**
 * The strip under the header of a hosted workshop: whether there is a copy, and the way to save one.
 * Each visit moves the expiry date, so it is only worth showing once it is close.
 */
export function WorkshopBanner({ onOpen }: { onOpen: () => void }) {
  const transfer = useWorkshopTransfer(onOpen)
  const { workshop, busy, working } = transfer
  if (!workshop || workshop.mode !== 'hosted' || !workshop.active) return null
  const ends = workshop.expires_at ? expiry(workshop.expires_at) : undefined

  return (
    <aside aria-label="Your workshop" className="border-b border-border bg-header text-[13px]">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-1.5">
        <p className="min-w-0 flex-[1_1_15rem]">
          <span className="font-semibold">Your workshop</span>
          <span className="text-muted-foreground"> · private to this browser</span>
          {ends?.soon && (
            <>
              <span className="text-muted-foreground"> · expires </span>
              <time
                dateTime={workshop.expires_at}
                className={`rounded-[2px] border-b-2 border-warning bg-warning-surface px-1 ${monoClass}`}
              >
                {ends.text}
              </time>
            </>
          )}
          <span className="text-muted-foreground"> · </span>
          <CopyStatus lastCopy={transfer.lastCopy} changed={transfer.changedSinceCopy} />
        </p>
        <div className="-mr-1.5 flex items-center gap-1.5">
          {busy === 'check' && <LoadingStatus label="Checking…" size="inline" className="mr-1 text-muted-foreground" />}
          {transfer.justSaved && <p role="status" className="sr-only">Copy downloaded.</p>}
          <Button type="button" size="sm" variant="outline" disabled={working} onClick={transfer.save}>
            <SaveCopyLabel saving={busy === 'save'} />
          </Button>
          <Button type="button" size="sm" variant="ghost" className="hidden sm:inline-flex" disabled={working} onClick={transfer.chooseFile}>
            Open a saved copy
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="sm" variant="ghost" disabled={working}>
                More
                <ChevronDownIcon data-icon="inline-end" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-44">
              <DropdownMenuItem className="sm:hidden" onSelect={transfer.chooseFile}>Open a saved copy</DropdownMenuItem>
              {workshop.started_with_samples && <DropdownMenuItem variant="destructive" onSelect={transfer.startEmpty}>Start empty</DropdownMenuItem>}
              {workshop.started_with_samples && <DropdownMenuSeparator />}
              <DropdownMenuItem asChild>
                <a href={runYourOwnUrl(workshop)} target="_blank" rel="noreferrer">Run your own</a>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {transfer.error && <p role="alert" className="mx-auto max-w-6xl px-4 pb-2 text-destructive">{transfer.error}</p>}
      {transfer.fileInput}
      {transfer.dialogs}
    </aside>
  )
}

/** The Settings section for saving and opening copies. On a hosted workshop it also says when it expires. */
export function WorkshopCopiesSection({ onOpen }: { onOpen: () => void }) {
  const transfer = useWorkshopTransfer(onOpen)
  const { workshop, hosted, busy, working, lastCopy } = transfer
  if (!workshop?.active) return null
  const ends = workshop.expires_at ? expiry(workshop.expires_at) : undefined

  return (
    <section aria-labelledby="settings-workshop" className={panelClass}>
      <h2 id="settings-workshop" className="font-semibold">{hosted ? 'Your workshop' : 'Workshop copies'}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {hosted
          ? 'This workshop is private to this browser and is deleted after 14 days without a visit. There are no accounts and no backups, so a saved copy is the only way to get it back, here or in your own install.'
          : 'Save everything in this workshop to one file, as a backup or to move it to another install. Opening a copy replaces what is here. AI settings are not part of a copy.'}
      </p>
      <p className="mt-2 text-sm text-muted-foreground">
        A copy is a <span className="font-mono text-[12.5px]">.tinkerbin</span> file with your parts, drawings, projects and idea history. Anyone who has the file can read it, notes and code included.
      </p>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
        {ends && (
          <>
            <dt className="text-muted-foreground">Expires</dt>
            <dd><time dateTime={workshop.expires_at} className={monoClass}>{ends.text}</time></dd>
          </>
        )}
        <dt className="text-muted-foreground">Last copy</dt>
        <dd>
          {lastCopy
            ? <time dateTime={lastCopy.date} className={monoClass}>{dateAndTime.format(new Date(lastCopy.date))}</time>
            : 'None saved on this browser'}
          {transfer.changedSinceCopy && <span className="font-medium"> · Changes since then</span>}
        </dd>
      </dl>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" disabled={working} onClick={transfer.save}><SaveCopyLabel saving={busy === 'save'} /></Button>
        <Button type="button" variant="outline" disabled={working} onClick={transfer.chooseFile}>Open a saved copy</Button>
        {hosted && workshop.started_with_samples && (
          <Button type="button" variant="ghost" className="text-destructive" disabled={working} onClick={transfer.startEmpty}>Start empty</Button>
        )}
        {busy === 'check' && <LoadingStatus label="Checking…" className="text-sm" />}
        {transfer.justSaved && <p role="status" className="text-sm text-muted-foreground">Copy downloaded. Check your downloads folder.</p>}
      </div>
      {transfer.error && <p role="alert" className="mt-3 text-[13px] text-destructive">{transfer.error}</p>}
      {transfer.fileInput}
      {transfer.dialogs}
    </section>
  )
}

/** The app's header with no navigation, for the screens shown before there is a workshop to navigate. */
export function WorkshopEntryShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-12 max-w-6xl items-center justify-between px-4 sm:h-14">
          <span role="img" aria-label="Tinkerbin"><TinkerbinLogo /></span>
          <ThemeSwitcher />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 pb-20">{children}</main>
    </div>
  )
}

// A few of the parts a new workshop starts with, as they appear in its inventory.
const starterKit = [
  { name: 'Arduino Uno R3 CH340', category: 'microcontroller', quantity: 1 },
  { name: 'Breadboard', category: 'tool', quantity: 1 },
  { name: '220 ohm resistor', category: 'passive', quantity: 10 },
  { name: 'Red LED', category: 'passive', quantity: 5 },
  { name: 'Button switch', category: 'passive', quantity: 6 },
  { name: 'DHT11 temperature and humidity module', category: 'sensor', quantity: 1 },
  { name: 'Passive buzzer', category: 'actuator', quantity: 1 },
] as const

const factLabelClass = 'font-semibold'
const factClass = 'text-muted-foreground'

export function WorkshopLanding({ onOpen }: { onOpen: () => void }) {
  const transfer = useWorkshopTransfer(onOpen)
  const { workshop, busy, working, blocked } = transfer
  const source = workshop?.source_url ?? sourceDefault

  return (
    <WorkshopEntryShell>
      <div className="space-y-6 pt-8">
        <div className="max-w-2xl">
          <PageTitle>Know what’s in your parts bin</PageTitle>
          <p className="mt-3 text-[15px]">
            Tinkerbin keeps track of the electronics you own, from boards and sensors to the last resistor. It suggests projects
            you can build from what is in stock, and plans each one with a parts list, a wiring diagram and code.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button type="button" disabled={working || blocked} onClick={transfer.start}>
              {busy === 'start' ? <LoadingStatus label="Starting…" size="inline" instead="Start a workshop" /> : 'Start a workshop'}
            </Button>
            <Button type="button" variant="outline" disabled={working || blocked} onClick={transfer.chooseFile}>Open a saved copy</Button>
            {busy === 'check' && <LoadingStatus label="Checking…" className="text-sm" />}
          </div>
          <p className="mt-2.5 text-[13px] text-muted-foreground">
            {blocked ? locksUnavailable : 'No account needed. You get a private workshop that belongs to this browser.'}
          </p>
          {transfer.error && <p role="alert" className="mt-2 text-[13px] text-destructive">{transfer.error}</p>}
        </div>

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <section aria-labelledby="landing-how" className="overflow-hidden rounded-md border border-border bg-card">
            <h2 id="landing-how" className="flex h-[34px] items-center border-b border-row bg-header px-4 text-[12.5px] font-medium text-muted-foreground">
              How it works
            </h2>
            <dl className="divide-y divide-row">
              <div className="grid gap-x-6 gap-y-0.5 px-4 py-3 sm:grid-cols-[9rem_1fr]">
                <dt className={factLabelClass}>What you get</dt>
                <dd className={factClass}>
                  A workshop stocked with an Arduino Uno Starter Kit and two starter projects, Blink an LED
                  and Pushbutton LED Control. Change anything, or clear it out and add your own parts.
                </dd>
              </div>
              <div className="grid gap-x-6 gap-y-0.5 px-4 py-3 sm:grid-cols-[9rem_1fr]">
                <dt className={factLabelClass}>How long it lasts</dt>
                <dd className={factClass}>
                  As long as you keep coming back. It is deleted after 14 days without a visit. There are no backups, and clearing this browser’s data loses it too.
                </dd>
              </div>
              <div className="grid gap-x-6 gap-y-0.5 px-4 py-3 sm:grid-cols-[9rem_1fr]">
                <dt className={factLabelClass}>Keeping your work</dt>
                <dd className={factClass}>
                  Save a copy downloads the whole workshop as a <span className="font-mono text-[12.5px]">.tinkerbin</span> file.
                  Open it here later, on another device, or in your own install.
                </dd>
              </div>
              <div className="grid gap-x-6 gap-y-0.5 px-4 py-3 sm:grid-cols-[9rem_1fr]">
                <dt className={factLabelClass}>AI is optional</dt>
                <dd className={factClass}>
                  Project ideas and drafts use your own Anthropic, OpenAI or Gemini key. It stays in the tab’s memory and is never stored.
                </dd>
              </div>
              <div className="grid gap-x-6 gap-y-0.5 px-4 py-3 sm:grid-cols-[9rem_1fr]">
                <dt className={factLabelClass}>Run your own</dt>
                <dd className={factClass}>
                  Tinkerbin is open source and made to be self-hosted, where your workshop is permanent and stays on your own machine.{' '}
                  <a className={linkClass} href={`${source}#run-it`} target="_blank" rel="noreferrer">Set it up yourself</a>
                </dd>
              </div>
            </dl>
          </section>

          <section aria-labelledby="landing-kit" className="overflow-hidden rounded-md border border-border bg-card">
            <div className="flex h-[34px] items-center gap-3 border-b border-row bg-header pr-4 text-[12.5px] font-medium text-muted-foreground">
              <span aria-hidden="true" className="w-[54px] text-right">Qty</span>
              <h2 id="landing-kit">In the starter kit</h2>
            </div>
            <ul>
              {starterKit.map((part) => (
                <li key={part.name} className="flex min-h-11 items-stretch border-b border-row">
                  <CategoryBand category={part.category} />
                  <span className="w-12 flex-none self-center text-right font-mono text-sm font-medium">{part.quantity}</span>
                  <span className="min-w-0 self-center py-1.5 pr-4 pl-3">
                    <span className="block truncate font-semibold">{part.name}</span>
                    <span className="block text-[12.5px] text-muted-foreground">{part.category}</span>
                  </span>
                </li>
              ))}
              <li className="px-4 py-2.5 text-[13px] text-muted-foreground">
                And the rest of the kit: more sensors, LEDs, resistors, a display and jumper wires.
              </li>
            </ul>
          </section>
        </div>

        <p className="text-[13px] text-muted-foreground">
          Free software under AGPL-3.0. <a className={linkClass} href={source} target="_blank" rel="noreferrer">Source code</a>
        </p>
      </div>
      {transfer.fileInput}
      {transfer.dialogs}
    </WorkshopEntryShell>
  )
}
