import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { Dialog } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, createProject, deleteIdea, generateIdeas, getIdeaHistory, getIdeasStatus } from '@/api/client'
import type { AIProvider, IdeaHistoryPage, IdeasInput, ProjectIdea, StoredIdea } from '@/api/types'
import { CategoryBand } from '@/components/CategoryBand'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { PageTitle } from '@/components/PageTitle'
import { appear, dialogMotion, overlayMotion } from '@/lib/motion'
import { LoadingStatus } from '@/components/LoadingStatus'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { aiProviderNames } from '@/lib/aiProviders'

const allowances = [
  { value: 0, label: 'Only parts I own' },
  { value: 1, label: 'Allow 1 extra part' },
  { value: 2, label: 'Allow up to 2 extra parts' },
] as const

const panelClass = 'rounded-md border border-border bg-card p-4 sm:p-5'

const generatedAt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function IdeasPage() {
  const queryClient = useQueryClient()
  const [cursors, setCursors] = useState<string[]>([])
  const before = cursors.at(-1)
  const history = useQuery({
    queryKey: ['ideas', 'history', before ?? null],
    queryFn: ({ signal }) => getIdeaHistory(before, signal),
    retry: false,
  })
  const next = history.data?.next_cursor

  useEffect(() => {
    if (before && history.isSuccess && !history.isFetching && history.data.generations.length === 0) {
      setCursors((current) => current.at(-1) === before ? current.slice(0, -1) : current)
    }
  }, [before, history.isSuccess, history.isFetching, history.data])

  async function showLatest() {
    // An initial read started before generation may still be in flight.
    await queryClient.cancelQueries({ queryKey: ['ideas', 'history'] })
    setCursors([])
    void queryClient.invalidateQueries({ queryKey: ['ideas', 'history'] })
  }

  const status = useQuery({
    queryKey: ['ideas', 'status'],
    queryFn: ({ signal }) => getIdeasStatus(signal),
    retry: false,
    refetchOnWindowFocus: false,
  })

  return (
    <div className="space-y-6 pt-8">
      <PageTitle>Ideas</PageTitle>
      {status.isPending && <LoadingStatus label="Checking Ideas status…" />}
      {status.isError && (
        <div className={panelClass}>
          <p role="alert">Could not check Ideas status.</p>
          <Button variant="outline" className="mt-3" onClick={() => void status.refetch()}>Try again</Button>
        </div>
      )}
      {status.isSuccess && !status.data.available && (
        <section className={panelClass}>
          <h2 className="font-semibold">Set up Ideas</h2>
          <p className="mt-1 text-muted-foreground">
            {status.data.missing_setting === 'api_key'
              ? `Add your ${aiProviderNames[status.data.provider]} API key in `
              : 'Choose an AI provider and add its API key in '}
            <Link className="font-semibold text-foreground underline underline-offset-4" to="/settings">Settings</Link>.
          </p>
        </section>
      )}
      {status.isSuccess && status.data.available && (
        status.data.has_stock ? <IdeasGenerator provider={status.data.provider} onGenerated={showLatest} /> : (
          <section className={panelClass}>
            <h2 className="font-semibold">No components in stock</h2>
            <p className="mt-1 text-muted-foreground">Add a component with stock to get project ideas.</p>
            <Button asChild className="mt-3"><Link to="/components/new">Add component</Link></Button>
          </section>
        )
      )}
      <section aria-labelledby="idea-history" className="space-y-6">
        <h2 id="idea-history" className="font-semibold">Idea history</h2>
        {history.isPending && <LoadingStatus label="Loading idea history…" />}
        {history.isError && (
          <div className={panelClass}>
            <p role="alert">Could not load idea history.</p>
            <Button variant="outline" className="mt-3" onClick={() => void history.refetch()}>Try again</Button>
          </div>
        )}
        {!before && history.isSuccess && history.data.generations.length === 0 && (
          <p className="text-muted-foreground">No ideas yet. Generated ideas will appear here.</p>
        )}
        {history.data?.generations.map((batch) => (
          <div key={batch.id} className="space-y-3">
            <time dateTime={batch.created_at} className="block font-mono text-[12.5px] tracking-[-0.01em] text-muted-foreground">
              {generatedAt.format(new Date(batch.created_at))}
            </time>
            {batch.inventory_limited && (
              <p className="text-sm text-muted-foreground">Some in-stock components were omitted. Generation uses up to 80 components within 24 KiB of inventory data.</p>
            )}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 [&>*:nth-child(2)]:[animation-delay:40ms] [&>*:nth-child(3)]:[animation-delay:80ms]">
              {batch.ideas.map((idea) => (
                <IdeaCard key={idea.id} generationId={batch.id} idea={idea} />
              ))}
            </div>
          </div>
        ))}
        {(before || next) && (
          <nav aria-label="Idea history pages" className="flex gap-2">
            {before && <Button variant="outline" onClick={() => setCursors(cursors.slice(0, -1))}>Newer</Button>}
            {next && <Button variant="outline" onClick={() => setCursors([...cursors, next])}>Older</Button>}
          </nav>
        )}
      </section>
    </div>
  )
}

function IdeasGenerator({ provider, onGenerated }: { provider: AIProvider; onGenerated: () => Promise<void> }) {
  const [mood, setMood] = useState('')
  const [allowance, setAllowance] = useState<IdeasInput['max_extra_parts']>(0)
  const request = useRef<AbortController | null>(null)
  // The button keeps its label while a request runs: the resistor below says what is waiting.
  const [generatedBefore, setGeneratedBefore] = useState(false)
  const generation = useMutation({
    mutationFn: ({ input, signal }: { input: IdeasInput; signal: AbortSignal }) => generateIdeas(input, signal),
    retry: false,
    onSuccess: async (result) => {
      if (result.ideas.length) await onGenerated()
    },
  })
  const trimmedMood = mood.trim()
  const moodTooLong = Array.from(trimmedMood).length > 200

  useEffect(() => () => request.current?.abort(), [])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (moodTooLong || request.current) return
    const controller = new AbortController()
    request.current = controller
    generation.mutate({
      input: { mood: trimmedMood || undefined, max_extra_parts: allowance },
      signal: controller.signal,
    }, { onSettled: () => { request.current = null; setGeneratedBefore(true) } })
  }

  return (
    <>
      <form className={`space-y-5 ${panelClass}`} onSubmit={submit}>
        <p className="text-sm text-muted-foreground">
          Generating sends your mood, the purchase allowance and up to 80 in-stock components (name, category, part number and quantity) to <strong>{aiProviderNames[provider]}</strong>.
        </p>
        <div className="space-y-1.5">
          <Label htmlFor="ideas-mood">Mood (optional)</Label>
          <Textarea
            id="ideas-mood"
            value={mood}
            onChange={(event) => setMood(event.target.value)}
            placeholder="A quick weekend build"
            aria-invalid={moodTooLong}
            aria-describedby={moodTooLong ? 'ideas-mood-error' : undefined}
          />
          {moodTooLong && <p id="ideas-mood-error" role="alert" className="text-sm text-destructive">Use up to 200 characters.</p>}
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Purchase allowance</legend>
          <div className="flex flex-col flex-wrap gap-2 sm:flex-row">
            {allowances.map(({ value, label }) => (
              <label key={value} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm has-checked:border-primary has-checked:bg-muted has-checked:font-semibold">
                <input
                  className="accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  type="radio"
                  name="ideas-allowance"
                  value={value}
                  checked={allowance === value}
                  onChange={() => setAllowance(value)}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <Button type="submit" disabled={moodTooLong || generation.isPending}>
          {generatedBefore ? 'Generate again' : 'Generate ideas'}
        </Button>
      </form>
      {generation.isPending && (
        <LoadingStatus label="Generating ideas…" size="hero" className={`py-8 sm:py-10 ${panelClass}`} />
      )}
      {generation.isError && (
        <p role="alert" className="text-destructive">
          {generation.error instanceof ApiError ? generation.error.message : 'Could not generate ideas. Check the connection to Tinkerbin and try again.'}
        </p>
      )}
      {generation.isSuccess && (
        <p role="status" className={generation.data.ideas.length ? 'sr-only' : 'text-muted-foreground'}>
          {generation.data.ideas.length
            ? `${generation.data.ideas.length} ${generation.data.ideas.length === 1 ? 'idea' : 'ideas'} ready.`
            : 'No usable ideas this time. Try a different mood or purchase allowance.'}
        </p>
      )}
    </>
  )
}

/** Names the idea's parts that the server no longer finds in the inventory. */
function missingParts(idea: ProjectIdea, error: ApiError): string[] {
  return idea.owned_parts.filter((_, index) => error.fields[`parts[${index}].component_id`]).map((part) => part.name)
}

/**
 * One idea in the history: its title, difficulty, the start of its description and a count of its
 * parts. Choosing it opens a popup with the whole idea, where it can be saved or deleted.
 */
function IdeaCard({ generationId, idea }: { generationId: string; idea: StoredIdea }) {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [saveError, setSaveError] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  // A ref, because two clicks in the same tick both see the mutation as idle.
  const busy = useRef(false)
  const removal = useMutation({
    mutationFn: () => deleteIdea(generationId, idea.id),
    retry: false,
    onSuccess: async () => {
      const filter = { queryKey: ['ideas', 'history'] }
      await queryClient.cancelQueries(filter)
      // Keep deleted cards out of cached pages even if the refresh fails.
      queryClient.setQueriesData<IdeaHistoryPage>(filter, (page) => {
        if (!page) return page
        return {
          ...page,
          generations: page.generations.map((batch) => batch.id === generationId
            ? { ...batch, ideas: batch.ideas.filter((item) => item.id !== idea.id) }
            : batch,
          ).filter((batch) => batch.ideas.length > 0),
        }
      })
      await queryClient.invalidateQueries(filter)
    },
    onError: () => { busy.current = false },
  })
  // Saving copies the idea. It does not check or change stock: that happens in the project.
  const save = useMutation({
    mutationFn: () => createProject({
      title: idea.title,
      description: idea.description,
      difficulty: idea.difficulty,
      parts: idea.owned_parts.map((part) => ({ component_id: part.component_id, quantity: part.quantity })),
      purchases: idea.purchases.map((part) => ({ name: part.name, quantity: part.quantity })),
    }),
    retry: false,
    onMutate: () => setSaveError(''),
    onSuccess: async (project) => {
      queryClient.setQueryData(['project', project.id], project)
      void queryClient.invalidateQueries({ queryKey: ['projects'] })
      await navigate({ to: '/projects/$projectId', params: { projectId: project.id } })
    },
    onError: (error) => {
      const missing = error instanceof ApiError ? missingParts(idea, error) : []
      if (missing.length > 0) {
        setSaveError(`${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} no longer in your inventory. Generate ideas again.`)
      } else {
        setSaveError(error instanceof ApiError ? error.message : 'Could not save the project. Check the connection to Tinkerbin and try again.')
      }
    },
  })

  const working = save.isPending || save.isSuccess || removal.isPending

  return (
    // Saving and deleting finish by taking this card away, so the popup stays put until they do.
    <Dialog.Root open={open} onOpenChange={(next) => { if (!working) setOpen(next) }}>
      {/* `relative` makes the card the box that the title button's overlay stretches across. */}
      <article className={`relative flex min-w-0 overflow-hidden rounded-md border border-border bg-card wrap-break-word hover:border-primary/60 hover:bg-muted/60 ${appear}`}>
        {/* The categories of the parts it uses, side by side like the bands on a resistor. */}
        <span aria-hidden="true" className="flex flex-none">
          {ownedCategories(idea).map((category) => <CategoryBand key={category} category={category} />)}
        </span>
        <div className="min-w-0 p-4">
          <h3 className="text-[15px] leading-tight font-semibold">
            <Dialog.Trigger asChild>
              <button
                type="button"
                className="cursor-pointer text-left outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:border focus-visible:after:border-primary focus-visible:after:ring-[3px] focus-visible:after:ring-primary/20"
              >
                {idea.title}
              </button>
            </Dialog.Trigger>
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">{difficultyLabel(idea)}</p>
          <p className="mt-2 line-clamp-2 text-sm">{idea.description}</p>
          <p className="mt-3 font-mono text-[12.5px] tracking-[-0.01em] text-muted-foreground">{partsSummary(idea)}</p>
        </div>
      </article>
      <Dialog.Portal>
        <Dialog.Overlay className={`fixed inset-0 z-50 bg-foreground/30 ${overlayMotion}`} />
        <Dialog.Content className={`fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-lg border border-border bg-card p-4 wrap-break-word text-card-foreground shadow-lg outline-none sm:p-5 ${dialogMotion}`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <Dialog.Title className="text-base leading-tight font-semibold">{idea.title}</Dialog.Title>
              <p className="mt-1 text-sm text-muted-foreground">{difficultyLabel(idea)}</p>
            </div>
            <Dialog.Close asChild>
              <Button type="button" variant="outline" size="sm" disabled={working}>Close</Button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="text-sm">{idea.description}</Dialog.Description>
          <div>
            <h4 className="text-sm font-semibold">Owned parts</h4>
            <ul className="mt-1.5 divide-y divide-row border-y border-row text-sm">
              {idea.owned_parts.map((part) => (
                <li key={part.component_id} className="flex items-center gap-2 py-1.5">
                  <CategoryBand category={part.category} />
                  <div className="min-w-0 flex-1">
                    <p>{part.name}</p>
                    <p className="text-xs text-muted-foreground">{part.category}</p>
                  </div>
                  <span className="font-mono">×{part.quantity}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="text-sm font-semibold">Parts to buy</h4>
            {idea.purchases.length ? (
              <ul className="mt-1.5 divide-y divide-row border-y border-row text-sm">
                {idea.purchases.map((part, index) => (
                  <li key={index} className="flex justify-between gap-2 py-1.5">
                    <span className="min-w-0">{part.name}</span><span className="font-mono">×{part.quantity}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-1 text-sm text-muted-foreground">None</p>}
          </div>
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                disabled={working}
                onClick={() => {
                  if (busy.current) return
                  busy.current = true
                  removal.reset()
                  save.mutate(undefined, { onError: () => { busy.current = false } })
                }}
              >
                {save.isPending ? <LoadingStatus label="Saving…" size="inline" instead="Save as project" /> : save.isSuccess ? 'Saved' : 'Save as project'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="text-destructive"
                disabled={working}
                onClick={() => { if (!busy.current) setConfirmingDelete(true) }}
              >
                {removal.isPending ? <LoadingStatus label="Deleting…" size="inline" instead="Delete idea" /> : 'Delete idea'}
              </Button>
            </div>
            {removal.isError && (
              <p role="alert" className="mt-2 text-sm text-destructive">Could not delete idea. Try again.</p>
            )}
            {saveError && <p role="alert" className="mt-2 text-sm text-destructive">{saveError}</p>}
          </div>
          <ConfirmDialog
            open={confirmingDelete}
            title={`Delete ${idea.title}?`}
            description="This removes it from your idea history. Saved projects and your inventory stay as they are. You can't undo this."
            confirmLabel="Delete idea"
            cancelLabel="Keep idea"
            destructive
            onCancel={() => setConfirmingDelete(false)}
            onConfirm={() => {
              setConfirmingDelete(false)
              if (busy.current) return
              busy.current = true
              setSaveError('')
              removal.mutate()
            }}
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function difficultyLabel(idea: ProjectIdea): string {
  return idea.difficulty.charAt(0).toUpperCase() + idea.difficulty.slice(1)
}

function ownedCategories(idea: ProjectIdea): string[] {
  return [...new Set(idea.owned_parts.map((part) => part.category))]
}

/** How many kinds of part an idea uses, such as "3 owned parts · 1 to buy". */
function partsSummary(idea: ProjectIdea): string {
  const owned = `${idea.owned_parts.length} owned ${idea.owned_parts.length === 1 ? 'part' : 'parts'}`
  return idea.purchases.length ? `${owned} · ${idea.purchases.length} to buy` : `${owned} · nothing to buy`
}
