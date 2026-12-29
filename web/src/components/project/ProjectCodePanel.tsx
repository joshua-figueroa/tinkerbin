import { lazy, Suspense, useState } from 'react'
import { ApiError } from '@/api/client'
import { LoadingStatus } from '@/components/LoadingStatus'
import { AiDraftNote } from '@/components/project/AiDraftNote'
import { CodeEditorTabs } from '@/components/project/CodeEditorTabs'
import { CodeFileTree } from '@/components/project/CodeFileTree'
import { Button } from '@/components/ui/button'
import { addFile, addFolder, deletePath, folderProblem, movedPath, movePath, setContent, setMainFile, type CodeFolder, type FolderChange } from '@/lib/codeFiles'
import { zipCodeFolder, zipFolderName } from '@/lib/codeZip'
import { errorMessage } from '@/lib/projectLabels'
import { copyText, downloadBytes } from '@/lib/textFile'

const CodeEditor = lazy(() => import('@/components/project/CodeEditor'))

interface ProjectCodePanelProps {
  /** The folder in the editor: saved, or the unsaved draft. */
  folder: CodeFolder
  savedFolder: CodeFolder
  openPaths: string[]
  activePath: string | null
  hasUnsavedChanges: boolean
  fromAiDraft: boolean
  disabled: boolean
  onFolderChange: (folder: CodeFolder) => void
  onOpenPathsChange: (openPaths: string[], activePath: string | null) => void
  onDiscard: () => void
  /** Saves `folder.files` in the order they are in, so a refusal can be matched to its file. */
  onSave: () => Promise<void>
}

const starterSketch = 'void setup() {\n}\n\nvoid loop() {\n}\n'

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** How a path is spelt in the folder, which can differ in case from how it was typed. */
function spelledAs(folder: CodeFolder, path: string): string {
  const lowerPath = path.toLowerCase()
  for (const existing of [...folder.files.map((file) => file.path), ...folder.emptyFolders]) {
    const lowerExisting = existing.toLowerCase()
    if (lowerExisting === lowerPath || lowerExisting.startsWith(`${lowerPath}/`)) return existing.slice(0, path.length)
  }
  return path
}

/** What the server refused, with each file named by its path. */
function saveProblems(error: unknown, folder: CodeFolder): string[] {
  const problems = [errorMessage(error, 'Unable to save the code')]
  if (!(error instanceof ApiError)) return problems
  for (const [field, message] of Object.entries(error.fields)) {
    const fileField = /^files\[(\d+)\]\.(path|content)$/.exec(field)
    const file = fileField ? folder.files[Number(fileField[1])] : undefined
    if (fileField && file) problems.push(`${file.path}: ${fileField[2]} ${message}`)
    else if (field === 'files') problems.push(`The files ${message}`)
    else if (field === 'main_path') problems.push(`The main file ${message}`)
  }
  return problems
}

/** The project's code folder: a file tree, tabs of open files and an editor. The page owns the draft so it survives switching tabs. */
export function ProjectCodePanel({ folder, savedFolder, openPaths, activePath, hasUnsavedChanges, fromAiDraft, disabled, onFolderChange, onOpenPathsChange, onDiscard, onSave }: ProjectCodePanelProps) {
  const [problems, setProblems] = useState<string[]>([])
  const [copyMessage, setCopyMessage] = useState('')
  const [justSaved, setJustSaved] = useState(false)

  // Tabs outlive their files when a draft is discarded or a newer version loads, so they are checked here.
  const filePaths = new Set(folder.files.map((file) => file.path))
  const shownOpenPaths = openPaths.filter((path) => filePaths.has(path))
  const shownPath = activePath !== null && filePaths.has(activePath) ? activePath : shownOpenPaths[0] ?? null
  const shownFile = folder.files.find((file) => file.path === shownPath)
  const savedContentByPath = new Map(savedFolder.files.map((file) => [file.path, file.content]))
  const changedPaths = new Set(folder.files.filter((file) => savedContentByPath.get(file.path) !== file.content).map((file) => file.path))

  function clearMessages() {
    setProblems([])
    setCopyMessage('')
    setJustSaved(false)
  }

  function changeFolder(next: CodeFolder) {
    clearMessages()
    onFolderChange(next)
  }

  function openFile(path: string) {
    onOpenPathsChange(shownOpenPaths.includes(path) ? shownOpenPaths : [...shownOpenPaths, path], path)
  }

  function closeFile(path: string) {
    const index = shownOpenPaths.indexOf(path)
    const remaining = shownOpenPaths.filter((open) => open !== path)
    onOpenPathsChange(remaining, shownPath === path ? remaining[Math.min(index, remaining.length - 1)] ?? null : shownPath)
  }

  function addFileAt(path: string, content = ''): string | null {
    const change = addFile(folder, path, content)
    if (!change.ok) return change.problem
    changeFolder(change.folder)
    const newPath = spelledAs(change.folder, path)
    onOpenPathsChange([...shownOpenPaths, newPath], newPath)
    return null
  }

  function move(from: string, to: string): string | null {
    const change = movePath(folder, from, to)
    if (!change.ok) return change.problem
    changeFolder(change.folder)
    const newPath = spelledAs(change.folder, to)
    onOpenPathsChange(shownOpenPaths.map((path) => movedPath(path, from, newPath)), shownPath === null ? null : movedPath(shownPath, from, newPath))
    return null
  }

  function apply(change: FolderChange): string | null {
    if (!change.ok) return change.problem
    changeFolder(change.folder)
    return null
  }

  function remove(path: string) {
    const fileCount = folder.files.filter((file) => file.path.startsWith(`${path}/`)).length
    const question = fileCount === 0 ? `Delete ${path}?` : `Delete ${path} and its ${fileCount} ${fileCount === 1 ? 'file' : 'files'}?`
    if (window.confirm(question)) changeFolder(deletePath(folder, path))
  }

  async function save() {
    clearMessages()
    const tooLarge = folderProblem(folder)
    if (tooLarge !== null) {
      setProblems([tooLarge])
      return
    }
    try {
      // Resolves without saving when the project changed elsewhere, so the status still checks for unsaved changes.
      await onSave()
      setJustSaved(true)
    } catch (saveError) {
      setProblems(saveProblems(saveError, folder))
    }
  }

  async function copyShownFile() {
    if (!shownFile) return
    try {
      await copyText(shownFile.content)
      setCopyMessage(`Copied ${nameOf(shownFile.path)}`)
    } catch {
      setCopyMessage('Could not copy. Select the text and copy it by hand.')
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {fromAiDraft && folder.files.length > 0 && <AiDraftNote what="code" />}

      <div className="grid overflow-hidden rounded-md border border-border bg-card md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
        <CodeFileTree
          folder={folder}
          changedPaths={changedPaths}
          activePath={shownPath}
          disabled={disabled}
          onOpen={openFile}
          onAddFile={addFileAt}
          onAddFolder={(path) => apply(addFolder(folder, path))}
          onMove={move}
          onDelete={remove}
          onSetMain={(path) => { apply(setMainFile(folder, path)) }}
        />
        <div className="flex min-w-0 flex-col">
          <CodeEditorTabs openPaths={shownOpenPaths} activePath={shownPath} changedPaths={changedPaths} onSelect={openFile} onClose={closeFile} />
          <div className="h-[60vh] min-h-64">
            {shownFile ? (
              <Suspense fallback={<LoadingStatus label="Loading the editor…" className="p-4 text-[13px]" />}>
                <CodeEditor path={shownFile.path} content={shownFile.content} disabled={disabled} onChange={(content) => changeFolder(setContent(folder, shownFile.path, content))} />
              </Suspense>
            ) : folder.files.length === 0 ? (
              <div className="flex h-full flex-col items-start gap-3 p-4">
                <p className="text-[13.5px] text-muted-foreground">This project has no code yet. Start with an empty sketch, or add your own files with New file.</p>
                <Button type="button" variant="outline" disabled={disabled} onClick={() => { addFileAt('sketch.ino', starterSketch) }}>Start with sketch.ino</Button>
              </div>
            ) : (
              <p className="p-4 text-[13.5px] text-muted-foreground">Choose a file to edit it.</p>
            )}
          </div>
        </div>
      </div>

      {problems.length > 0 && (
        <div className="text-[13px] text-destructive" role="alert">
          {problems.map((problem) => <p key={problem}>{problem}</p>)}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={disabled || !hasUnsavedChanges} onClick={() => void save()}>Save code</Button>
        {hasUnsavedChanges && <Button type="button" variant="outline" disabled={disabled} onClick={() => { clearMessages(); onDiscard() }}>Discard changes</Button>}
        <Button type="button" variant="outline" disabled={!shownFile} onClick={() => void copyShownFile()}>
          {shownFile ? `Copy ${nameOf(shownFile.path)}` : 'Copy'}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={folder.files.length === 0}
          onClick={() => { downloadBytes(`${zipFolderName(folder.mainPath)}.zip`, zipCodeFolder(folder), 'application/zip'); setCopyMessage('') }}
        >
          Download folder
        </Button>
      </div>
      <p className="text-[13px] text-muted-foreground" role="status">
        {copyMessage || (hasUnsavedChanges ? 'Unsaved changes' : justSaved ? 'Code saved' : '')}
      </p>
    </div>
  )
}
