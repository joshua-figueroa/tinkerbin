import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, createProject, listProjects } from '@/api/client'
import type { ProjectSummary } from '@/api/types'
import { PageTitle } from '@/components/PageTitle'
import { fadeIn } from '@/lib/motion'
import { LoadingStatus } from '@/components/LoadingStatus'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
        <ul className="overflow-hidden rounded-md border border-border bg-card">
          {projectsQuery.data.map((project) => <ProjectRow key={project.id} project={project} />)}
        </ul>
      )}
    </section>
  )
}

function ProjectRow({ project }: { project: ProjectSummary }) {
  return (
    <li className={`flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-row px-4 py-3.5 last:border-b-0 ${fadeIn}`}>
      <div className="min-w-0">
        <Link
          className="rounded-sm text-[15px] font-semibold wrap-break-word underline-offset-4 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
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
      <p className="text-[13px] text-muted-foreground">
        <span className="font-semibold text-foreground">{statusLabels[project.status]}</span>
        {project.difficulty && <> · {difficultyLabels[project.difficulty]}</>}
      </p>
    </li>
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
    <form className="flex flex-wrap items-start gap-2" onSubmit={submit}>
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
