// The rules here are the ones the server enforces in internal/projects/codefiles.go.

export interface CodeFile {
  path: string
  content: string
}

/** A project's code as it is edited. Folders are not stored, so an empty one lives only here. */
export interface CodeFolder {
  files: CodeFile[]
  /** The top-level file the sketch is named after, or '' when no file is at the top level. */
  mainPath: string
  emptyFolders: string[]
}

export type CodeTreeNode =
  | { kind: 'folder'; name: string; path: string; children: CodeTreeNode[] }
  | { kind: 'file'; name: string; path: string }

export type FolderChange = { ok: true; folder: CodeFolder } | { ok: false; problem: string }

const namePattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const nameRule = 'Use 1 to 64 letters, digits, dots, dashes or underscores, starting with a letter or digit.'
const levelRule = 'Use at most 4 levels.'
const mainFileRule = 'The main file stays at the top level. Set another main file first.'
const maxLevels = 4
const maxFiles = 50
const maxFileBytes = 200 * 1024
const maxTotalBytes = 1024 * 1024

function refuse(problem: string): FolderChange {
  return { ok: false, problem }
}

function isInside(path: string, folderPath: string): boolean {
  return path.startsWith(`${folderPath}/`)
}

function isTopLevel(path: string): boolean {
  return !path.includes('/')
}

function ancestorsOf(path: string): string[] {
  const segments = path.split('/')
  return segments.slice(1).map((_, index) => segments.slice(0, index + 1).join('/'))
}

function pathProblem(path: string, levels: number): string | null {
  const segments = path.split('/')
  if (!segments.every((segment) => namePattern.test(segment))) return nameRule
  return segments.length > levels ? levelRule : null
}

/** Keyed in lower case, because the zip is unpacked on file systems that ignore case. */
function foldersByLowerPath(folder: CodeFolder): Map<string, string> {
  const folders = new Map<string, string>()
  for (const path of [...folder.files.flatMap((file) => ancestorsOf(file.path)), ...folder.emptyFolders.flatMap((empty) => [...ancestorsOf(empty), empty])]) {
    if (!folders.has(path.toLowerCase())) folders.set(path.toLowerCase(), path)
  }
  return folders
}

function existingAt(folder: CodeFolder, path: string): string | null {
  const lowerPath = path.toLowerCase()
  const lowerAncestors = ancestorsOf(lowerPath)
  const file = folder.files.find((other) => other.path.toLowerCase() === lowerPath || lowerAncestors.includes(other.path.toLowerCase()))
  if (file) return file.path
  return foldersByLowerPath(folder).get(lowerPath) ?? null
}

/** Spells the folders of a path the way they are already spelt, so "Src/a.h" joins "src". */
function withExistingFolderCase(folder: CodeFolder, path: string): string {
  const folders = foldersByLowerPath(folder)
  const segments = path.split('/')
  for (let depth = segments.length - 1; depth > 0; depth--) {
    const existing = folders.get(segments.slice(0, depth).join('/').toLowerCase())
    if (existing !== undefined) return [existing, ...segments.slice(depth)].join('/')
  }
  return path
}

function withoutFilledFolders(emptyFolders: string[], files: CodeFile[]): string[] {
  const filled = new Set(files.flatMap((file) => ancestorsOf(file.path.toLowerCase())))
  return emptyFolders.filter((empty) => !filled.has(empty.toLowerCase()))
}

function firstTopLevelPath(files: CodeFile[]): string {
  return files.map((file) => file.path).filter(isTopLevel).sort(compareNames)[0] ?? ''
}

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true }) || (a < b ? -1 : a > b ? 1 : 0)
}

export function buildTree(folder: CodeFolder): CodeTreeNode[] {
  const root: CodeTreeNode[] = []
  const folderNodes = new Map<string, Extract<CodeTreeNode, { kind: 'folder' }>>()
  function childrenOf(folderPath: string): CodeTreeNode[] {
    if (folderPath === '') return root
    let node = folderNodes.get(folderPath)
    if (!node) {
      const parentPath = folderPath.includes('/') ? folderPath.slice(0, folderPath.lastIndexOf('/')) : ''
      node = { kind: 'folder', name: folderPath.slice(folderPath.lastIndexOf('/') + 1), path: folderPath, children: [] }
      folderNodes.set(folderPath, node)
      childrenOf(parentPath).push(node)
    }
    return node.children
  }
  for (const empty of folder.emptyFolders) childrenOf(empty)
  for (const file of folder.files) {
    const parentPath = isTopLevel(file.path) ? '' : file.path.slice(0, file.path.lastIndexOf('/'))
    childrenOf(parentPath).push({ kind: 'file', name: file.path.slice(file.path.lastIndexOf('/') + 1), path: file.path })
  }
  function sort(nodes: CodeTreeNode[]): CodeTreeNode[] {
    for (const node of nodes) if (node.kind === 'folder') sort(node.children)
    return nodes.sort((a, b) => (a.kind === b.kind ? compareNames(a.name, b.name) : a.kind === 'folder' ? -1 : 1))
  }
  return sort(root)
}

export function addFile(folder: CodeFolder, path: string, content = ''): FolderChange {
  const problem = pathProblem(path, maxLevels)
  if (problem) return refuse(problem)
  const existing = existingAt(folder, path)
  if (existing !== null) return refuse(`${existing} already exists.`)
  if (folder.files.length >= maxFiles) return refuse(`A project can hold at most ${maxFiles} files.`)
  const newPath = withExistingFolderCase(folder, path)
  const files = [...folder.files, { path: newPath, content }]
  return {
    ok: true,
    folder: {
      files,
      mainPath: folder.mainPath === '' && isTopLevel(newPath) ? newPath : folder.mainPath,
      emptyFolders: withoutFilledFolders(folder.emptyFolders, files),
    },
  }
}

export function addFolder(folder: CodeFolder, path: string): FolderChange {
  // One level is kept free for a file inside it.
  const problem = pathProblem(path, maxLevels - 1)
  if (problem) return refuse(problem)
  const existing = existingAt(folder, path)
  if (existing !== null) return refuse(`${existing} already exists.`)
  return { ok: true, folder: { ...folder, emptyFolders: [...folder.emptyFolders, withExistingFolderCase(folder, path)] } }
}

export function movePath(folder: CodeFolder, from: string, to: string): FolderChange {
  if (from === to) return { ok: true, folder }
  return folder.files.some((file) => file.path === from) ? moveFile(folder, from, to) : moveFolder(folder, from, to)
}

function moveFile(folder: CodeFolder, from: string, to: string): FolderChange {
  const problem = pathProblem(to, maxLevels)
  if (problem) return refuse(problem)
  const others = { ...folder, files: folder.files.filter((file) => file.path !== from) }
  const existing = existingAt(others, to)
  if (existing !== null) return refuse(`${existing} already exists.`)
  if (from === folder.mainPath && !isTopLevel(to)) return refuse(mainFileRule)
  const newPath = withExistingFolderCase(others, to)
  const files = folder.files.map((file) => (file.path === from ? { ...file, path: newPath } : file))
  let mainPath = folder.mainPath
  if (from === mainPath || (mainPath === '' && isTopLevel(newPath))) mainPath = newPath
  return { ok: true, folder: { files, mainPath, emptyFolders: withoutFilledFolders(folder.emptyFolders, files) } }
}

function moveFolder(folder: CodeFolder, from: string, to: string): FolderChange {
  const problem = pathProblem(to, maxLevels - 1)
  if (problem) return refuse(problem)
  const stays = (path: string) => path !== from && !isInside(path, from)
  const others = { ...folder, files: folder.files.filter((file) => stays(file.path)), emptyFolders: folder.emptyFolders.filter(stays) }
  const existing = existingAt(others, to)
  if (existing !== null) return refuse(`${existing} already exists.`)
  const newFolderPath = withExistingFolderCase(others, to)
  const files = folder.files.map((file) => ({ ...file, path: movedPath(file.path, from, newFolderPath) }))
  if (files.some((file) => file.path.split('/').length > maxLevels)) return refuse(levelRule)
  const emptyFolders = folder.emptyFolders.map((empty) => movedPath(empty, from, newFolderPath))
  return { ok: true, folder: { files, mainPath: folder.mainPath, emptyFolders: withoutFilledFolders(emptyFolders, files) } }
}

/** Where a path ends up after the file or folder `from` has moved to `to`. */
export function movedPath(path: string, from: string, to: string): string {
  if (path === from) return to
  return isInside(path, from) ? to + path.slice(from.length) : path
}

export function deletePath(folder: CodeFolder, path: string): CodeFolder {
  const stays = (other: string) => other !== path && !isInside(other, path)
  const files = folder.files.filter((file) => stays(file.path))
  return {
    files,
    mainPath: stays(folder.mainPath) ? folder.mainPath : firstTopLevelPath(files),
    emptyFolders: folder.emptyFolders.filter(stays),
  }
}

export function setMainFile(folder: CodeFolder, path: string): FolderChange {
  if (!isTopLevel(path) || !folder.files.some((file) => file.path === path)) return refuse('The main file must be a file at the top level.')
  return { ok: true, folder: { ...folder, mainPath: path } }
}

export function setContent(folder: CodeFolder, path: string, content: string): CodeFolder {
  return { ...folder, files: folder.files.map((file) => (file.path === path ? { ...file, content } : file)) }
}

/** Empty folders are not compared, because they are not saved. */
export function sameFolder(a: CodeFolder, b: CodeFolder): boolean {
  if (a.mainPath !== b.mainPath || a.files.length !== b.files.length) return false
  const contentByPath = new Map(a.files.map((file) => [file.path, file.content]))
  return b.files.every((file) => contentByPath.get(file.path) === file.content)
}

export function folderProblem(folder: CodeFolder): string | null {
  if (folder.files.length > maxFiles) return `A project can hold at most ${maxFiles} files.`
  const encoder = new TextEncoder()
  let totalBytes = 0
  for (const file of folder.files) {
    const bytes = encoder.encode(file.content).length
    if (bytes > maxFileBytes) return `${file.path} is larger than 200 KiB.`
    totalBytes += bytes
  }
  return totalBytes > maxTotalBytes ? 'The files together are larger than 1 MiB.' : null
}
