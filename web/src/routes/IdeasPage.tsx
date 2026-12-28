import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, createProject, deleteIdea, generateIdeas, getIdeaHistory, getIdeasStatus } from '@/api/client'
import type { IdeaHistoryPage, IdeasInput, IdeasProvider, ProjectIdea, StoredIdea } from '@/api/types'
import { CategoryBand } from '@/components/CategoryBand'
import { PageTitle } from '@/components/PageTitle'
import { ResistorLoader } from '@/components/ResistorLoader'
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
    <div className="space-y-5 pt-6">
      <PageTitle>Project ideas</PageTitle>
      {status.isPending && <p role="status" className="text-muted-foreground">Checking Ideas status…</p>}
      {status.isError && (
        <div className={panelClass}>
          <p role="alert">Could not check Ideas status.</p>
          <Button variant="outline" className="mt-3" onClick={() => void status.refetch()}>Retry status</Button>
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
      <section aria-labelledby="idea-history" className="space-y-4">
        <h2 id="idea-history" className="text-lg font-semibold">Idea History</h2>
        {history.isPending && <p role="status" className="text-muted-foreground">Loading idea history…</p>}
        {history.isError && (
          <div className={panelClass}>
            <p role="alert">Could not load idea history.</p>
            <Button variant="outline" className="mt-3" onClick={() => void history.refetch()}>Retry history</Button>
          </div>
        )}
        {!before && history.isSuccess && history.data.generations.length === 0 && (
          <p className="text-muted-foreground">No ideas yet. Generated ideas will appear here.</p>
        )}
        {history.data?.generations.map((batch) => (
          <div key={batch.id} className="space-y-2">
            <time dateTime={batch.created_at} className="block text-sm font-medium">
              {new Date(batch.created_at).toLocaleString()}
            </time>
            {batch.inventory_limited && (
              <p className="text-sm text-muted-foreground">Some in-stock components were omitted. Generation uses up to 80 components within 24 KiB of inventory data.</p>
            )}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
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

function IdeasGenerator({ provider, onGenerated }: { provider: IdeasProvider; onGenerated: () => Promise<void> }) {
  const [mood, setMood] = useState('')
  const [allowance, setAllowance] = useState<IdeasInput['max_extra_parts']>(0)
  const request = useRef<AbortController | null>(null)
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
    }, { onSettled: () => { request.current = null } })
  }

  return (
    <>
      <form className={`space-y-4 ${panelClass}`} onSubmit={submit}>
        <p className="text-sm text-muted-foreground">
          {provider === 'fake' ? 'The local fake provider uses sample responses.' : (
            <>Generation sends your mood, purchase allowance, and up to 80 in-stock component names, categories, part numbers and quantities to <strong>{aiProviderNames[provider]}</strong>, with temporary references and a 24 KiB inventory limit.</>
          )}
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
              <label key={value} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm has-checked:border-primary has-checked:bg-muted">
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
          {generation.isPending ? 'Generating ideas' : generation.isIdle ? 'Generate ideas' : 'Generate again'}
        </Button>
      </form>
      {generation.isPending && (
        <div role="status" className={`flex flex-col items-center gap-3 py-8 sm:py-10 ${panelClass}`}>
          <ResistorLoader />
          <p className="text-muted-foreground">Generating ideas…</p>
        </div>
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

function IdeaCard({ generationId, idea }: { generationId: string; idea: StoredIdea }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [saveError, setSaveError] = useState('')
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

  return (
    <article className={`min-w-0 space-y-3 wrap-break-word ${panelClass}`}>
      <div>
        <h3 className="text-lg leading-tight font-semibold">{idea.title}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{idea.difficulty.charAt(0).toUpperCase() + idea.difficulty.slice(1)}</p>
      </div>
      <p className="text-sm">{idea.description}</p>
      <div>
        <h4 className="text-sm font-semibold">Owned parts</h4>
        <ul className="mt-1 space-y-1 text-sm">
          {idea.owned_parts.map((part) => (
            <li key={part.component_id} className="flex items-center gap-2">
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
          <ul className="mt-1 space-y-1 text-sm">
            {idea.purchases.map((part, index) => (
              <li key={index} className="flex justify-between gap-2">
                <span className="min-w-0">{part.name}</span><span className="font-mono">×{part.quantity}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">None</p>}
      </div>
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={save.isPending || save.isSuccess || removal.isPending}
          onClick={() => {
            if (busy.current) return
            busy.current = true
            removal.reset()
            save.mutate(undefined, { onError: () => { busy.current = false } })
          }}
        >
          {save.isPending || save.isSuccess ? 'Saving…' : 'Save as project'}
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="text-destructive"
          disabled={save.isPending || save.isSuccess || removal.isPending}
          onClick={() => {
            if (busy.current || !window.confirm(`Delete “${idea.title}” from idea history? This cannot be undone. Saved projects and inventory will stay unchanged.`)) return
            busy.current = true
            setSaveError('')
            removal.mutate()
          }}
        >
          {removal.isPending ? 'Deleting…' : 'Delete idea'}
        </Button>
        {removal.isError && (
          <p role="alert" className="mt-2 text-sm text-destructive">Could not delete idea. Try again.</p>
        )}
        {saveError && <p role="alert" className="mt-2 text-sm text-destructive">{saveError}</p>}
      </div>
    </article>
  )
}
