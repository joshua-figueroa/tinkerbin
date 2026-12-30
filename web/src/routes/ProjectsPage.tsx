import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, createProject, listProjects } from '@/api/client'
import { projectStatusValues } from '@/api/types'
import type { ProjectStatus, ProjectSummary } from '@/api/types'
import { PageTitle } from '@/components/PageTitle'
import { fadeIn } from '@/lib/motion'
import { LoadingStatus } from '@/components/LoadingStatus'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { difficultyLabels, errorMessage, statusLabels } from '@/lib/projectLabels'

const panelClass = 'rounded-md border border-border bg-card p-4 sm:p-5'

export function ProjectsPage() {
  const projectsQuery = useQuery({ queryKey: ['projects'], queryFn: listProjects, retry: false })

  return (
    <section className="space-y-6">
      <PageTitle className="mt-8">Projects</PageTitle>
      <NewProjectForm />
      {projectsQuery.isPending && <LoadingStatus label="Loading projects…" />}
      {projectsQuery.isError && (
        <div className={panelClass}>
          <p role="alert">Could not load projects.</p>
          <Button variant="outline" className="mt-3" onClick={() => void projectsQuery.refetch()}>Try again</Button>
        </div>
      )}
      {projectsQuery.data?.length === 0 && (
        <div className={panelClass}>
          <h2 className="font-semibold">No projects yet</h2>
          <p className="mt-1 text-muted-foreground">Save an idea as a project, or start a blank one above.</p>
          <Button asChild variant="outline" className="mt-3"><Link to="/ideas">Browse ideas</Link></Button>
        </div>
      )}
      {projectsQuery.data && projectsQuery.data.length > 0 && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <div aria-hidden="true" className="flex h-[34px] items-center justify-between border-b border-row bg-header px-4 text-[12.5px] font-medium text-muted-foreground">
            <span>Project</span>
            <span>Status</span>
          </div>
          <ul>
            {projectsQuery.data.map((project) => <ProjectRow key={project.id} project={project} />)}
          </ul>
        </div>
      )}
    </section>
  )
}

function ProjectRow({ project }: { project: ProjectSummary }) {
  return (
    // `relative` makes the row the box that the title link's overlay stretches across.
    <li className={`relative flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-row px-4 py-3 last:border-b-0 hover:bg-muted/60 ${fadeIn}`}>
      <div className="min-w-0">
        <Link
          className="font-semibold wrap-break-word outline-none after:absolute after:inset-0 focus-visible:after:rounded-[3px] focus-visible:after:border focus-visible:after:border-primary focus-visible:after:ring-[3px] focus-visible:after:ring-primary/20 focus-visible:after:ring-inset"
          to="/projects/$projectId"
          params={{ projectId: project.id }}
        >
          {project.title}
        </Link>
        <p className="mt-0.5 text-[13px] text-muted-foreground">
          <span className="font-mono text-[12.5px]">{project.part_count}</span> {project.part_count === 1 ? 'part' : 'parts'}
          {project.holds_parts && <span className="font-semibold text-primary"> · Holding parts</span>}
        </p>
      </div>
      <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
        {project.difficulty && <span>{difficultyLabels[project.difficulty]} ·</span>}
        <StatusPads status={project.status} />
        <span className="font-semibold text-foreground">{statusLabels[project.status]}</span>
      </p>
    </li>
  )
}

/** The project page's status track at the size of a row. Decorative: the status is written beside it. */
function StatusPads({ status }: { status: ProjectStatus }) {
  const current = projectStatusValues.indexOf(status)
  return (
    <span aria-hidden="true" className="flex items-center">
      {projectStatusValues.map((value, step) => (
        <span key={value} className="flex items-center">
          {step > 0 && <span className={cn('h-0.5 w-2.5', step <= current ? 'bg-primary' : 'bg-muted-foreground/35')} />}
          <span
            className={cn(
              'block size-2.5 rounded-full border-2',
              step < current || (step === current && step === projectStatusValues.length - 1) ? 'border-primary bg-primary'
                : step === current ? 'border-primary' : 'border-muted-foreground/50',
            )}
          />
        </span>
      ))}
    </span>
  )
}

function NewProjectForm() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [title, setTitle] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (creating || title.trim() === '') return
    setCreating(true)
    setError('')
    try {
      const project = await createProject({ title: title.trim() })
      queryClient.setQueryData(['project', project.id], project)
      void queryClient.invalidateQueries({ queryKey: ['projects'] })
      await navigate({ to: '/projects/$projectId', params: { projectId: project.id } })
    } catch (createError) {
      setError(createError instanceof ApiError && createError.fields.title
        ? `Title ${createError.fields.title}`
        : errorMessage(createError, 'Unable to create the project'))
      setCreating(false)
    }
  }

  return (
    <form className="flex flex-wrap items-start gap-2 rounded-md border border-border bg-card p-3" onSubmit={submit}>
      <div className="min-w-0 flex-[1_1_16rem]">
        <label className="sr-only" htmlFor="new-project-title">New project title</label>
        <Input
          id="new-project-title"
          maxLength={80}
          placeholder="Name a new project"
          value={title}
          aria-invalid={Boolean(error)}
          onChange={(event) => setTitle(event.currentTarget.value)}
        />
        {error && <p className="mt-1.5 text-[13px] text-destructive" role="alert">{error}</p>}
      </div>
      <Button type="submit" disabled={creating || title.trim() === ''}>{creating ? <LoadingStatus label="Creating…" size="inline" instead="Start blank project" /> : 'Start blank project'}</Button>
    </form>
  )
}
