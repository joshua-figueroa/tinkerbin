import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useCallback, useRef, useState } from 'react'
import { ApiError, deleteProject, getProject, isProjectChanged, saveProjectCode, saveProjectDiagram, updateProject } from '@/api/client'
import { projectStatusValues } from '@/api/types'
import type { Project, ProjectDetailsInput, ProjectStatus } from '@/api/types'
import { PageTitle } from '@/components/PageTitle'
import { ProjectCodePanel } from '@/components/project/ProjectCodePanel'
import { DeleteProjectDialog } from '@/components/project/DeleteProjectDialog'
import { ProjectDetailsForm } from '@/components/project/ProjectDetailsForm'
import { ProjectNotesPanel } from '@/components/project/ProjectNotesPanel'
import { ProjectPartsPanel } from '@/components/project/ProjectPartsPanel'
import { ProjectWiringPanel } from '@/components/project/ProjectWiringPanel'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useUnsavedChangesWarning } from '@/hooks/useUnsavedChangesWarning'
import { difficultyLabels, errorMessage, statusLabels } from '@/lib/projectLabels'

interface ProjectPageProps {
  projectId: string
}

const backLinkClass = 'mt-4 inline-block rounded-sm text-[13.5px] font-semibold text-primary underline underline-offset-4 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:ring-[3px] focus-visible:ring-primary/20'
const statusChipClass = [
  'h-8 border-border bg-card px-3 text-[13px] font-normal hover:bg-muted',
  'data-[state=on]:border-foreground data-[state=on]:bg-foreground data-[state=on]:text-white',
  'data-[state=on]:hover:bg-foreground data-[state=on]:hover:text-white',
].join(' ')
const tabClass = 'h-9 flex-none px-3 text-[14px]'

function isStatus(value: string): value is ProjectStatus {
  return projectStatusValues.some((status) => status === value)
}

/** Marks a tab that holds changes not yet saved. */
function UnsavedMark() {
  return (
    <>
      <span className="ml-1 text-warning" aria-hidden="true">●</span>
      <span className="sr-only"> (unsaved changes)</span>
    </>
  )
}

function BackToProjectsLink() {
  return <Link className={backLinkClass} to="/projects">Back to projects</Link>
}

export function ProjectPage({ projectId }: ProjectPageProps) {
  const projectQuery = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => getProject(projectId),
    retry: false,
  })

  if (projectQuery.isPending) return <p className="mt-6 text-muted-foreground" role="status">Loading project…</p>
  if (projectQuery.error instanceof ApiError && projectQuery.error.status === 404) {
    return (
      <section>
        <BackToProjectsLink />
        <p className="mt-3">Project not found</p>
      </section>
    )
  }
  if (projectQuery.isError) {
    return (
      <section>
        <BackToProjectsLink />
        <div className="mt-3 rounded-md border border-border bg-card p-4">
          <p role="alert">Could not load this project.</p>
          <Button variant="outline" className="mt-3" onClick={() => void projectQuery.refetch()}>Try again</Button>
        </div>
      </section>
    )
  }
  return <ProjectWorkspace project={projectQuery.data} onReload={async () => { await projectQuery.refetch() }} />
}

interface ProjectWorkspaceProps {
  project: Project
  onReload: () => Promise<void>
}

function ProjectWorkspace({ project, onReload }: ProjectWorkspaceProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [writesInFlight, setWritesInFlight] = useState(0)
  const writing = useRef(false)
  const [changedElsewhere, setChangedElsewhere] = useState(false)
  const [editingDetails, setEditingDetails] = useState(false)
  const [headerError, setHeaderError] = useState('')
  const [deleting, setDeleting] = useState(false)
  // Null until the notes are edited, so a reload shows the saved notes rather than a stale copy.
  const [notesDraft, setNotesDraft] = useState<string | null>(null)
  // The same for the wiring and the code. An empty diagram draft means "no diagram".
  const [diagramDraft, setDiagramDraft] = useState<string | null>(null)
  const [codeDraft, setCodeDraft] = useState<string | null>(null)
  const [filenameDraft, setFilenameDraft] = useState<string | null>(null)

  const busy = writesInFlight > 0
  const notesChanged = notesDraft !== null && notesDraft !== project.notes
  const savedDiagram = project.diagram ?? ''
  const diagramChanged = diagramDraft !== null && diagramDraft !== savedDiagram
  const codeChanged = (codeDraft !== null && codeDraft !== project.code) || (filenameDraft !== null && filenameDraft !== project.code_filename)
  const allowLeaving = useUnsavedChangesWarning(notesChanged || diagramChanged || codeChanged)
  const holdsParts = project.parts.some((part) => part.quantity_taken > 0)

  /**
   * Runs one write with the version this screen last saw. A stale version is not an error to show
   * next to the control: it raises the "changed elsewhere" banner and resolves to nothing.
   */
  const write = useCallback(async (request: (version: number) => Promise<Project>): Promise<Project | undefined> => {
    // One write at a time: a second one would carry a version the first is about to replace.
    // A ref, because two clicks in the same tick both see `busy` as false.
    if (writing.current) return undefined
    writing.current = true
    setWritesInFlight((count) => count + 1)
    try {
      const updated = await request(project.version)
      queryClient.setQueryData(['project', project.id], updated)
      setChangedElsewhere(false)
      // Stock and the list's summaries may both have moved.
      void queryClient.invalidateQueries({ queryKey: ['projects'] })
      void queryClient.invalidateQueries({ queryKey: ['components'] })
      void queryClient.invalidateQueries({ queryKey: ['component'] })
      return updated
    } catch (error) {
      if (isProjectChanged(error)) {
        setChangedElsewhere(true)
        return undefined
      }
      if (error instanceof ApiError && error.code === 'insufficient_stock') {
        // Show the stock levels that caused the refusal.
        void queryClient.invalidateQueries({ queryKey: ['project', project.id] })
      }
      throw error
    } finally {
      writing.current = false
      setWritesInFlight((count) => count - 1)
    }
  }, [project.id, project.version, queryClient])

  function details(overrides: Partial<ProjectDetailsInput>): ProjectDetailsInput {
    return {
      title: project.title,
      description: project.description,
      difficulty: project.difficulty,
      status: project.status,
      notes: project.notes,
      ...overrides,
    }
  }

  async function changeStatus(status: ProjectStatus) {
    setHeaderError('')
    try {
      await write((version) => updateProject(project.id, version, details({ status })))
    } catch (error) {
      setHeaderError(errorMessage(error, 'Unable to change the status'))
    }
  }

  async function saveNotes() {
    if (notesDraft === null) return
    const saved = await write((version) => updateProject(project.id, version, details({ notes: notesDraft })))
    if (saved) setNotesDraft(null)
  }

  async function saveDiagram() {
    if (diagramDraft === null) return
    // Blank text removes the diagram. Anything else is saved exactly as typed.
    const diagram = diagramDraft.trim() === '' ? null : diagramDraft
    const saved = await write((version) => saveProjectDiagram(project.id, version, diagram, diagram !== null && project.wiring_from_ai_draft))
    if (saved) setDiagramDraft(null)
  }

  async function saveCode() {
    const file = { filename: filenameDraft ?? project.code_filename, code: codeDraft ?? project.code }
    const saved = await write((version) => saveProjectCode(project.id, version, file, file.code !== '' && project.code_from_ai_draft))
    if (saved) {
      setCodeDraft(null)
      setFilenameDraft(null)
    }
  }

  async function remove(returnParts?: boolean) {
    setDeleting(true)
    setHeaderError('')
    try {
      await deleteProject(project.id, returnParts)
      queryClient.removeQueries({ queryKey: ['project', project.id] })
      void queryClient.invalidateQueries({ queryKey: ['projects'] })
      void queryClient.invalidateQueries({ queryKey: ['components'] })
      void queryClient.invalidateQueries({ queryKey: ['component'] })
      allowLeaving()
      await navigate({ to: '/projects' })
    } catch (error) {
      setHeaderError(errorMessage(error, 'Unable to delete the project'))
      setDeleting(false)
    }
  }

  return (
    <section>
      <BackToProjectsLink />
      <PageTitle className="mt-2.5">{project.title}</PageTitle>
      {project.description && <p className="mt-2 max-w-prose wrap-break-word text-[15px]">{project.description}</p>}
      {project.difficulty && <p className="mt-1 text-[13px] text-muted-foreground">{difficultyLabels[project.difficulty]}</p>}

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={1.5}
          aria-label="Status"
          value={project.status}
          disabled={busy}
          onValueChange={(value) => { if (isStatus(value) && value !== project.status) void changeStatus(value) }}
        >
          {projectStatusValues.map((status) => (
            <ToggleGroupItem className={statusChipClass} key={status} value={status}>{statusLabels[status]}</ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className="flex flex-wrap gap-2">
          {!editingDetails && <Button type="button" variant="outline" onClick={() => setEditingDetails(true)}>Edit details</Button>}
          <DeleteProjectDialog projectTitle={project.title} holdsParts={holdsParts} deleting={deleting} onConfirm={(returnParts) => void remove(returnParts)} />
        </div>
      </div>
      {headerError && <p className="mt-3 text-[13px] text-destructive" role="alert">{headerError}</p>}

      {editingDetails && (
        <ProjectDetailsForm
          project={project}
          disabled={busy}
          onCancel={() => setEditingDetails(false)}
          onSave={async (changes) => {
            const saved = await write((version) => updateProject(project.id, version, details(changes)))
            if (saved) setEditingDetails(false)
          }}
        />
      )}

      {changedElsewhere && (
        <div className="mt-4 rounded-md border border-warning bg-warning-surface p-3.5" role="alert">
          <p className="font-semibold">This project was changed in another tab or window.</p>
          <p className="mt-0.5 text-[13.5px]">Your last change was not saved, so nothing was overwritten. Anything you typed is still here.</p>
          <Button
            type="button"
            variant="outline"
            className="mt-2.5 bg-card"
            onClick={() => void onReload().then(() => setChangedElsewhere(false))}
          >
            Load latest version
          </Button>
        </div>
      )}

      <Tabs defaultValue="parts" className="mt-5 gap-4">
        <div className="-mx-4 overflow-x-auto border-b border-border px-4">
          <TabsList variant="line" className="h-10 justify-start gap-1 p-0">
            <TabsTrigger className={tabClass} value="parts">Parts</TabsTrigger>
            <TabsTrigger className={tabClass} value="wiring">Wiring{diagramChanged && <UnsavedMark />}</TabsTrigger>
            <TabsTrigger className={tabClass} value="code">Code{codeChanged && <UnsavedMark />}</TabsTrigger>
            <TabsTrigger className={tabClass} value="notes">Notes{notesChanged && <UnsavedMark />}</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="parts">
          <ProjectPartsPanel project={project} busy={busy} write={write} />
        </TabsContent>
        <TabsContent value="wiring">
          <ProjectWiringPanel
            value={diagramDraft ?? savedDiagram}
            hasSavedDiagram={project.diagram !== null}
            hasUnsavedChanges={diagramChanged}
            fromAiDraft={project.wiring_from_ai_draft}
            disabled={busy}
            onChange={setDiagramDraft}
            onDiscard={() => setDiagramDraft(null)}
            onSave={saveDiagram}
          />
        </TabsContent>
        <TabsContent value="code">
          <ProjectCodePanel
            filename={filenameDraft ?? project.code_filename}
            code={codeDraft ?? project.code}
            hasUnsavedChanges={codeChanged}
            fromAiDraft={project.code_from_ai_draft}
            disabled={busy}
            onFilenameChange={setFilenameDraft}
            onCodeChange={setCodeDraft}
            onDiscard={() => { setCodeDraft(null); setFilenameDraft(null) }}
            onSave={saveCode}
          />
        </TabsContent>
        <TabsContent value="notes">
          <ProjectNotesPanel
            value={notesDraft ?? project.notes}
            hasUnsavedChanges={notesChanged}
            disabled={busy}
            onChange={setNotesDraft}
            onSave={saveNotes}
          />
        </TabsContent>
      </Tabs>
    </section>
  )
}
