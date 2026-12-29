import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { PencilIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Dialog } from 'radix-ui'
import { ApiError, deleteProject, generateProjectDraft, getProject, getProjectDraftPreview, isProjectChanged, saveProjectCode, saveProjectDiagram, updateProject } from '@/api/client'
import { projectStatusValues } from '@/api/types'
import type { AIDraft, Project, ProjectDetailsInput, ProjectStatus } from '@/api/types'
import { PageTitle } from '@/components/PageTitle'
import { LoadingStatus } from '@/components/LoadingStatus'
import { ProjectCodePanel } from '@/components/project/ProjectCodePanel'
import { ProjectDraftPanel } from '@/components/project/ProjectDraftPanel'
import { DeleteProjectDialog } from '@/components/project/DeleteProjectDialog'
import { ProjectDetailsForm } from '@/components/project/ProjectDetailsForm'
import { ProjectNotesPanel } from '@/components/project/ProjectNotesPanel'
import { ProjectPartsPanel } from '@/components/project/ProjectPartsPanel'
import { ProjectWiringPanel } from '@/components/project/ProjectWiringPanel'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useComponentDrawings } from '@/hooks/useComponentDrawings'
import { useUnsavedChangesWarning } from '@/hooks/useUnsavedChangesWarning'
import { sameFolder, type CodeFolder } from '@/lib/codeFiles'
import { difficultyLabels, errorMessage, statusLabels } from '@/lib/projectLabels'

interface ProjectPageProps {
  projectId: string
}

const backLinkClass = 'mt-4 inline-block rounded-sm text-[13.5px] font-semibold text-primary underline underline-offset-4 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:ring-[3px] focus-visible:ring-primary/20'
const statusChipClass = [
  'h-8 border-border bg-card px-3 text-[13px] font-normal hover:bg-muted',
  'data-[state=on]:border-foreground data-[state=on]:bg-foreground data-[state=on]:text-card',
  'data-[state=on]:hover:bg-foreground data-[state=on]:hover:text-card',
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

  if (projectQuery.isPending) return <LoadingStatus label="Loading project…" className="mt-6" />
  if (projectQuery.error instanceof ApiError && projectQuery.error.status === 404) {
    return (
      <section>
        <BackToProjectsLink />
        <p className="mt-3">Project not found</p>
      </section>
    )
  }
  // A refresh that fails in the background must not replace the page, which may hold unsaved text.
  if (!projectQuery.data) {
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
  return <ProjectWorkspace key={projectId} project={projectQuery.data} onReload={async () => {
    const { data, isSuccess } = await projectQuery.refetch()
    return isSuccess ? data : undefined
  }} />
}

interface ProjectWorkspaceProps {
  project: Project
  /** Fetches the project again. Resolves to nothing if that fails. */
  onReload: () => Promise<Project | undefined>
}

function ProjectWorkspace({ project, onReload }: ProjectWorkspaceProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [writesInFlight, setWritesInFlight] = useState(0)
  const writing = useRef(false)
  const [saveRefused, setSaveRefused] = useState(false)
  const [reloadFailed, setReloadFailed] = useState(false)
  const [loadingLatest, setLoadingLatest] = useState(false)
  const [editingDetails, setEditingDetails] = useState(false)
  const editDetailsButton = useRef<HTMLButtonElement>(null)
  const wasEditingDetails = useRef(false)
  const [headerError, setHeaderError] = useState('')
  const [deleting, setDeleting] = useState(false)
  // Null until the notes are edited, so a reload shows the saved notes rather than a stale copy.
  const [notesDraft, setNotesDraft] = useState<string | null>(null)
  // The same for the wiring and the code. An empty diagram draft means "no diagram".
  const [diagramDraft, setDiagramDraft] = useState<string | null>(null)
  const [codeDraft, setCodeDraft] = useState<CodeFolder | null>(null)
  const savedCode = useMemo<CodeFolder>(() => ({
    files: project.files.map(({ path, content }) => ({ path, content })),
    mainPath: project.files.find((file) => file.is_main)?.path ?? '',
    emptyFolders: [],
  }), [project.files])
  // The Code tab opens on the main file. The panel drops tabs whose files are gone.
  const [openCodePaths, setOpenCodePaths] = useState<string[]>(() => (savedCode.mainPath === '' ? [] : [savedCode.mainPath]))
  const [activeCodePath, setActiveCodePath] = useState<string | null>(() => savedCode.mainPath || null)
  const [diagramDraftFromAI, setDiagramDraftFromAI] = useState<boolean | null>(null)
  const [codeDraftFromAI, setCodeDraftFromAI] = useState<boolean | null>(null)
  const [draftOpen, setDraftOpen] = useState(false)
  const [aiDraft, setAIDraft] = useState<AIDraft | null>(null)
  const [drafting, setDrafting] = useState(false)
  const [applyingDraft, setApplyingDraft] = useState(false)
  const [draftError, setDraftError] = useState<unknown>(null)
  const [draftSaveNotice, setDraftSaveNotice] = useState('')
  const draftPreviewQuery = useQuery({
    queryKey: ['project-draft-preview', project.id, project.version],
    queryFn: ({ signal }) => getProjectDraftPreview(project.id, signal),
    enabled: draftOpen && !aiDraft,
    retry: false,
  })

  // The form replaces the pencil button, so closing it would otherwise leave the keyboard nowhere.
  useEffect(() => {
    if (wasEditingDetails.current && !editingDetails) editDetailsButton.current?.focus()
    wasEditingDetails.current = editingDetails
  }, [editingDetails])

  const drawings = useComponentDrawings()

  const busy = writesInFlight > 0
  const notesChanged = notesDraft !== null && notesDraft !== project.notes
  const savedDiagram = project.diagram ?? ''
  const diagramChanged = diagramDraft !== null && diagramDraft !== savedDiagram
  const codeChanged = codeDraft !== null && !sameFolder(codeDraft, savedCode)
  const allowLeaving = useUnsavedChangesWarning(notesChanged || diagramChanged || codeChanged)
  const holdsParts = project.parts.some((part) => part.quantity_taken > 0)

  // The version that unsaved text is based on. The project itself can be refreshed in the
  // background, so sending its version would let old text replace a newer save from another tab.
  const [baseVersion, setBaseVersion] = useState(project.version)
  const hasUnsavedText = notesChanged || diagramChanged || codeChanged || editingDetails
  if (!hasUnsavedText && project.version > baseVersion) setBaseVersion(project.version)
  const changedElsewhere = saveRefused || (hasUnsavedText && project.version > baseVersion)
  const draftStale = aiDraft !== null && (saveRefused || aiDraft.version !== baseVersion || aiDraft.version !== project.version)

  /**
   * Runs one write with the version this screen last saw. A stale version is not an error to show
   * next to the control: it raises the "changed elsewhere" banner and resolves to nothing.
   */
  const write = useCallback(async (request: (version: number) => Promise<Project>, versionOverride?: number): Promise<Project | undefined> => {
    // One write at a time: a second one would carry a version the first is about to replace.
    // A ref, because two clicks in the same tick both see `busy` as false.
    if (writing.current) return undefined
    writing.current = true
    setWritesInFlight((count) => count + 1)
    try {
      // The lower of the two, in case a slow refresh put an older copy back on screen.
      const currentVersion = versionOverride ?? Math.min(baseVersion, project.version)
      const updated = await request(currentVersion)
      queryClient.setQueryData(['project', project.id], updated)
      setBaseVersion(updated.version)
      setSaveRefused(false)
      // Stock and the list's summaries may both have moved.
      void queryClient.invalidateQueries({ queryKey: ['projects'] })
      void queryClient.invalidateQueries({ queryKey: ['components'] })
      void queryClient.invalidateQueries({ queryKey: ['component'] })
      return updated
    } catch (error) {
      if (isProjectChanged(error)) {
        setSaveRefused(true)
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
  }, [baseVersion, project.id, project.version, queryClient])

  /** The user takes on the newer version. Unsaved text stays, and may now replace it. */
  async function loadLatestVersion() {
    if (loadingLatest) return
    setLoadingLatest(true)
    try {
      const latest = await onReload()
      setReloadFailed(latest === undefined)
      if (latest === undefined) return
      setBaseVersion(latest.version)
      setSaveRefused(false)
    } finally {
      setLoadingLatest(false)
    }
  }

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
    const saved = await write((version) => saveProjectDiagram(project.id, version, diagram, diagram !== null && (diagramDraftFromAI ?? project.wiring_from_ai_draft)))
    if (saved) {
      setDiagramDraft(null)
      setDiagramDraftFromAI(null)
    }
  }

  async function saveCode() {
    const folder = codeDraft ?? savedCode
    const saved = await write((version) => saveProjectCode(
      project.id, version, { files: folder.files, main_path: folder.mainPath },
      folder.files.length > 0 && (codeDraftFromAI ?? project.code_from_ai_draft),
    ))
    if (saved) {
      setCodeDraft(null)
      setCodeDraftFromAI(null)
      setDraftSaveNotice('')
    }
  }

  function showCodeFile(path: string) {
    setOpenCodePaths([path])
    setActiveCodePath(path)
  }

  async function requestDraft() {
    setDraftError(null)
    setDrafting(true)
    try {
      const generated = await generateProjectDraft(project.id)
      setAIDraft(generated)
    } catch (error) {
      setDraftError(error)
    } finally {
      setDrafting(false)
    }
  }

  async function useDraft(part: 'wiring' | 'code' | 'both') {
    if (!aiDraft || draftStale || applyingDraft || writing.current) return
    const useWiring = part === 'wiring' || part === 'both'
    const useCode = part === 'code' || part === 'both'
    const replacesWiring = useWiring && (diagramChanged || savedDiagram !== '')
    const replacesCode = useCode && (codeChanged || project.files.length > 0)
    if ((replacesWiring || replacesCode) && !window.confirm('Replace the current wiring or code with this AI-generated draft?')) return
    setDraftError(null)
    setApplyingDraft(true)
    let version = aiDraft.version
    let savedWiring = false
    let codeWasSaved = false
    let saveError: unknown = null
    try {
      if (useWiring) {
        const saved = await write((currentVersion) => saveProjectDiagram(project.id, currentVersion, aiDraft.diagram, true), version)
        if (!saved) return
        version = saved.version
        savedWiring = true
        setDiagramDraft(null)
        setDiagramDraftFromAI(null)
      }
      if (useCode) {
        const saved = await write((currentVersion) => saveProjectCode(project.id, currentVersion, { files: [{ path: aiDraft.filename, content: aiDraft.code }], main_path: aiDraft.filename }, true), version)
        if (!saved) return
        codeWasSaved = true
        setCodeDraft(null)
        showCodeFile(aiDraft.filename)
        setCodeDraftFromAI(null)
        setDraftSaveNotice('')
      }
      setAIDraft(null)
      setDraftOpen(false)
    } catch (error) {
      saveError = error
      setDraftError(error)
    } finally {
      if (savedWiring && useCode && !codeWasSaved) {
        setCodeDraft({ files: [{ path: aiDraft.filename, content: aiDraft.code }], mainPath: aiDraft.filename, emptyFolders: [] })
        showCodeFile(aiDraft.filename)
        setCodeDraftFromAI(true)
        setAIDraft(null)
        setDraftError(null)
        const reason = saveError ? ` ${errorMessage(saveError, 'The code save failed.')}` : ''
        setDraftSaveNotice(`Wiring was saved. The code is still unsaved in the Code tab.${reason}`)
      }
      setApplyingDraft(false)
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
      {editingDetails ? (
        <>
          <h1 className="sr-only">{project.title}</h1>
          <ProjectDetailsForm
            project={project}
            disabled={busy}
            onCancel={() => setEditingDetails(false)}
            onSave={async (changes) => {
              const saved = await write((version) => updateProject(project.id, version, details(changes)))
              if (saved) setEditingDetails(false)
            }}
          />
        </>
      ) : (
        <div className="mt-2.5 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <PageTitle>{project.title}</PageTitle>
            {project.description && <p className="mt-2 max-w-prose wrap-break-word text-[15px]">{project.description}</p>}
            {project.difficulty && <p className="mt-1 text-[13px] text-muted-foreground">{difficultyLabels[project.difficulty]}</p>}
          </div>
          <Button
            ref={editDetailsButton}
            type="button"
            variant="outline"
            size="icon-lg"
            className="size-[34px]"
            aria-label="Edit details"
            title="Edit details"
            onClick={() => setEditingDetails(true)}
          >
            <PencilIcon />
          </Button>
        </div>
      )}
      {busy && <LoadingStatus label="Saving project changes…" className="mt-3 text-[13px]" />}
      {deleting && <LoadingStatus label="Deleting project…" className="mt-3 text-[13px]" />}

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
          <Dialog.Root open={draftOpen} onOpenChange={(open) => { if (!applyingDraft) setDraftOpen(open) }}>
            <Dialog.Trigger asChild>
              <Button type="button" variant="outline">AI wiring and code draft</Button>
            </Dialog.Trigger>
            <ProjectDraftPanel
              preview={draftPreviewQuery.data}
              previewLoading={!aiDraft && (draftPreviewQuery.isPending || draftPreviewQuery.isFetching)}
              previewError={draftPreviewQuery.error}
              drafting={drafting}
              applying={applyingDraft}
              busy={busy}
              draft={aiDraft}
              stale={draftStale}
              draftError={draftError}
              saveNotice={draftSaveNotice}
              currentDiagram={diagramDraft ?? savedDiagram}
              currentCode={(codeDraft ?? savedCode).files.find((file) => file.path === (codeDraft ?? savedCode).mainPath)?.content ?? ''}
              drawings={drawings}
              onRetryPreview={() => { setDraftError(null); void draftPreviewQuery.refetch() }}
              onDraft={() => void requestDraft()}
              onUse={useDraft}
              onDiscard={() => { setAIDraft(null); setDraftError(null) }}
            />
          </Dialog.Root>
          <DeleteProjectDialog projectTitle={project.title} holdsParts={holdsParts} deleting={deleting} onConfirm={(returnParts) => void remove(returnParts)} />
        </div>
      </div>
      {headerError && <p className="mt-3 text-[13px] text-destructive" role="alert">{headerError}</p>}
      {!draftOpen && draftSaveNotice && <p className="mt-3 text-[13px] text-destructive" role="alert">{draftSaveNotice}</p>}

      {changedElsewhere && (
        <div className="mt-4 rounded-md border border-warning bg-warning-surface p-3.5" role="alert">
          <p className="font-semibold">This project was changed in another tab or window.</p>
          <p className="mt-0.5 text-[13.5px]">
            Your latest changes here are not saved, so nothing was overwritten. Anything you typed is still here.
            After you load the latest version, saving your text replaces the newer text, and Discard changes shows the newer text instead.
          </p>
          <Button
            type="button"
            variant="outline"
            className="mt-2.5 bg-card"
            disabled={loadingLatest}
            onClick={() => void loadLatestVersion()}
          >
            {loadingLatest ? <LoadingStatus label="Loading latest version…" size="inline" /> : 'Load latest version'}
          </Button>
          {reloadFailed && <p className="mt-2 text-[13.5px] text-destructive">Could not load the latest version. Try again.</p>}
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
            project={project}
            drawings={drawings}
            value={diagramDraft ?? savedDiagram}
            hasSavedDiagram={project.diagram !== null}
            hasUnsavedChanges={diagramChanged}
            fromAiDraft={diagramDraftFromAI ?? project.wiring_from_ai_draft}
            disabled={busy}
            onChange={setDiagramDraft}
            onDiscard={() => { setDiagramDraft(null); setDiagramDraftFromAI(null) }}
            onSave={saveDiagram}
            write={write}
          />
        </TabsContent>
        <TabsContent value="code">
          <ProjectCodePanel
            folder={codeDraft ?? savedCode}
            savedFolder={savedCode}
            openPaths={openCodePaths}
            activePath={activeCodePath}
            hasUnsavedChanges={codeChanged}
            fromAiDraft={codeDraftFromAI ?? project.code_from_ai_draft}
            disabled={busy}
            onFolderChange={setCodeDraft}
            onOpenPathsChange={(openPaths, activePath) => { setOpenCodePaths(openPaths); setActiveCodePath(activePath) }}
            onDiscard={() => { setCodeDraft(null); setCodeDraftFromAI(null); setDraftSaveNotice('') }}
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
