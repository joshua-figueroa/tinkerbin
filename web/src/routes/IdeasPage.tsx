import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, generateIdeas, getIdeasStatus } from '@/api/client'
import type { IdeasInput, IdeasProvider, ProjectIdea } from '@/api/types'
import { CategoryBand } from '@/components/CategoryBand'
import { PageTitle } from '@/components/PageTitle'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

const providerNames: Record<IdeasProvider, string> = {
  anthropic: 'Anthropic Claude',
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  fake: 'Local fake provider',
}

const allowances = [
  { value: 0, label: 'Only parts I own' },
  { value: 1, label: 'Allow 1 extra part' },
  { value: 2, label: 'Allow up to 2 extra parts' },
] as const

const panelClass = 'rounded-md border border-border bg-card p-4 sm:p-5'

export function IdeasPage() {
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
          <p className="mt-1 text-muted-foreground">Set <code className="font-mono break-all">{status.data.missing_setting}</code> on the server and restart Tinkerbin.</p>
        </section>
      )}
      {status.isSuccess && status.data.available && (
        status.data.has_stock ? <IdeasGenerator provider={status.data.provider} /> : (
          <section className={panelClass}>
            <h2 className="font-semibold">No components in stock</h2>
            <p className="mt-1 text-muted-foreground">Add a component with stock to get project ideas.</p>
            <Button asChild className="mt-3"><Link to="/components/new">Add component</Link></Button>
          </section>
        )
      )}
    </div>
  )
}

function IdeasGenerator({ provider }: { provider: IdeasProvider }) {
  const [mood, setMood] = useState('')
  const [allowance, setAllowance] = useState<IdeasInput['max_extra_parts']>(0)
  const request = useRef<AbortController | null>(null)
  const generation = useMutation({
    mutationFn: ({ input, signal }: { input: IdeasInput; signal: AbortSignal }) => generateIdeas(input, signal),
    retry: false,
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
            <>Generation sends your mood, purchase allowance, and up to 80 in-stock component names, categories, part numbers and quantities to <strong>{providerNames[provider]}</strong>, with temporary references and a 24 KiB inventory limit.</>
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
      {generation.isPending && <p role="status" className="text-muted-foreground">Generating ideas…</p>}
      {generation.isError && (
        <p role="alert" className="text-destructive">
          {generation.error instanceof ApiError ? generation.error.message : 'Could not generate ideas. Check the connection to Tinkerbin and try again.'}
        </p>
      )}
      {generation.isSuccess && (
        <section aria-labelledby="ideas-results">
          <h2 id="ideas-results" className="mb-2 text-lg font-semibold">Suggestions</h2>
          <p role="status" className={generation.data.ideas.length ? 'sr-only' : 'text-muted-foreground'}>
            {generation.data.ideas.length
              ? `${generation.data.ideas.length} ${generation.data.ideas.length === 1 ? 'idea' : 'ideas'} ready.`
              : 'No usable ideas this time. Try a different mood or purchase allowance.'}
          </p>
          {generation.data.inventory_limited && (
            <p className="mb-3 text-sm text-muted-foreground">Some in-stock components were omitted. Generation uses up to 80 components within 24 KiB of inventory data.</p>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {generation.data.ideas.map((idea, index) => <IdeaCard key={index} idea={idea} />)}
          </div>
        </section>
      )}
    </>
  )
}

function IdeaCard({ idea }: { idea: ProjectIdea }) {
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
    </article>
  )
}
