import { ChevronDownIcon, ChevronRightIcon, EllipsisIcon, FileIcon, FilePlusIcon, FolderIcon, FolderPlusIcon } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { buildTree, type CodeFolder, type CodeTreeNode } from '@/lib/codeFiles'
import { cn } from '@/lib/utils'

interface CodeFileTreeProps {
  folder: CodeFolder
  changedPaths: ReadonlySet<string>
  activePath: string | null
  disabled: boolean
  onOpen: (path: string) => void
  /** These three return why the change was refused, or null when it was made. */
  onAddFile: (path: string) => string | null
  onAddFolder: (path: string) => string | null
  onMove: (from: string, to: string) => string | null
  onDelete: (path: string) => void
  onSetMain: (path: string) => void
}

type Naming =
  | { kind: 'file' | 'folder'; parentPath: string; value: string; problem: string }
  | { kind: 'rename'; path: string; value: string; problem: string }

interface Row {
  node: CodeTreeNode
  level: number
}

function parentOf(path: string): string {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
}

function visibleRows(nodes: CodeTreeNode[], collapsed: ReadonlySet<string>, level = 1): Row[] {
  return nodes.flatMap((node) => [
    { node, level },
    ...(node.kind === 'folder' && !collapsed.has(node.path) ? visibleRows(node.children, collapsed, level + 1) : []),
  ])
}

const namingLabels = { file: 'File name', folder: 'Folder name' }

export function CodeFileTree({ folder, changedPaths, activePath, disabled, onOpen, onAddFile, onAddFolder, onMove, onDelete, onSetMain }: CodeFileTreeProps) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [selectedPath, setSelectedPath] = useState<string | null>(activePath)
  const [naming, setNaming] = useState<Naming | null>(null)
  const [menuPath, setMenuPath] = useState<string | null>(null)
  const [shownOnNarrowScreens, setShownOnNarrowScreens] = useState(true)
  const list = useRef<HTMLDivElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  // Set when a name is confirmed, so the keyboard lands on the new row once it exists.
  const rowToFocus = useRef<string | null>(null)

  const rows = visibleRows(buildTree(folder), collapsed)
  const selectedNode = rows.find((row) => row.node.path === selectedPath)?.node
  const namingKey = naming === null ? '' : naming.kind === 'rename' ? `rename ${naming.path}` : `${naming.kind} ${naming.parentPath}`

  useEffect(() => {
    if (namingKey === '') return
    nameInput.current?.focus()
    if (namingKey.startsWith('rename')) nameInput.current?.select()
  }, [namingKey])

  useEffect(() => {
    if (rowToFocus.current === null) return
    rowElement(rowToFocus.current)?.focus()
    rowToFocus.current = null
  })

  function rowElement(path: string): HTMLElement | null {
    return list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`) ?? null
  }

  function setExpanded(path: string, expanded: boolean) {
    setCollapsed((current) => {
      const next = new Set(current)
      if (expanded) next.delete(path)
      else next.add(path)
      return next
    })
  }

  function startNew(kind: 'file' | 'folder') {
    const parentPath = selectedNode === undefined ? '' : selectedNode.kind === 'folder' ? selectedNode.path : parentOf(selectedNode.path)
    if (parentPath !== '') setExpanded(parentPath, true)
    setShownOnNarrowScreens(true)
    setNaming({ kind, parentPath, value: parentPath === '' ? '' : `${parentPath}/`, problem: '' })
  }

  function startRename(path: string) {
    setNaming({ kind: 'rename', path, value: path, problem: '' })
  }

  function confirmNaming() {
    if (naming === null) return
    const path = naming.value.trim()
    const problem = naming.kind === 'rename' ? onMove(naming.path, path) : naming.kind === 'file' ? onAddFile(path) : onAddFolder(path)
    if (problem !== null) {
      setNaming({ ...naming, problem })
      return
    }
    setNaming(null)
    setSelectedPath(path)
    rowToFocus.current = path
  }

  function cancelNaming() {
    if (naming?.kind === 'rename') rowToFocus.current = naming.path
    setNaming(null)
  }

  function activate(node: CodeTreeNode) {
    setSelectedPath(node.path)
    if (node.kind === 'file') onOpen(node.path)
    else setExpanded(node.path, collapsed.has(node.path))
  }

  function onRowKeyDown(event: KeyboardEvent<HTMLDivElement>, row: Row, index: number) {
    // Keys pressed in the row's menu arrive here too.
    if (event.target !== event.currentTarget) return
    const { node } = row
    const focusRow = (target: Row | undefined) => { if (target) rowElement(target.node.path)?.focus() }
    switch (event.key) {
      case 'ArrowDown': focusRow(rows[index + 1]); break
      case 'ArrowUp': focusRow(rows[index - 1]); break
      case 'ArrowRight':
        if (node.kind !== 'folder') return
        if (collapsed.has(node.path)) setExpanded(node.path, true)
        else if (node.children.length > 0) focusRow(rows[index + 1])
        break
      case 'ArrowLeft':
        if (node.kind === 'folder' && !collapsed.has(node.path)) setExpanded(node.path, false)
        else focusRow(rows.find((other) => other.node.path === parentOf(node.path)))
        break
      case 'Enter':
      case ' ': activate(node); break
      case 'F2': if (!disabled) startRename(node.path); break
      case 'Delete': if (!disabled) onDelete(node.path); break
      case 'Backspace':
        // A Mac keyboard has no Delete key of this kind. Cmd+Backspace is what its file managers use.
        if (!event.metaKey && !event.ctrlKey) return
        if (!disabled) onDelete(node.path)
        break
      case 'ContextMenu': if (!disabled) setMenuPath(node.path); break
      case 'F10':
        if (!event.shiftKey) return
        if (!disabled) setMenuPath(node.path)
        break
      default: return
    }
    event.preventDefault()
  }

  function nameField(level: number) {
    if (naming === null) return null
    const label = naming.kind === 'rename' ? `New path for ${naming.path}` : namingLabels[naming.kind]
    return (
      <div className="py-0.5 pr-2" style={{ paddingLeft: `${level * 0.75}rem` }} key="naming">
        <input
          ref={nameInput}
          className="h-7 w-full rounded-sm border border-input bg-background px-1.5 font-mono text-[12.5px] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/20 aria-invalid:border-destructive"
          aria-label={label}
          aria-invalid={naming.problem !== ''}
          aria-describedby={naming.problem ? 'code-file-name-problem' : undefined}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={naming.value}
          onChange={(event) => setNaming({ ...naming, value: event.currentTarget.value, problem: '' })}
          onKeyDown={(event) => {
            if (event.key === 'Enter') confirmNaming()
            else if (event.key === 'Escape') cancelNaming()
            else return
            event.preventDefault()
          }}
          onBlur={() => { if (naming.problem === '') setNaming(null) }}
        />
        {naming.problem && <p className="mt-1 text-[12.5px] text-destructive" id="code-file-name-problem" role="alert">{naming.problem}</p>}
      </div>
    )
  }

  const tabStopPath = selectedNode?.path ?? rows[0]?.node.path

  return (
    <div className="flex min-w-0 flex-col border-b border-border md:border-r md:border-b-0">
      <div className="flex h-9 items-center justify-between gap-1 border-b border-border bg-header pr-1 pl-2.5">
        <button
          type="button"
          className="flex items-center gap-1 rounded-sm text-[12.5px] font-semibold text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/20 md:pointer-events-none"
          aria-expanded={shownOnNarrowScreens}
          aria-controls="code-file-tree"
          onClick={() => setShownOnNarrowScreens((shown) => !shown)}
        >
          {shownOnNarrowScreens ? <ChevronDownIcon className="size-3.5 md:hidden" /> : <ChevronRightIcon className="size-3.5 md:hidden" />}
          Files
        </button>
        <div className="flex">
          <Button type="button" variant="ghost" size="icon-sm" aria-label="New file" title="New file" disabled={disabled} onClick={() => startNew('file')}><FilePlusIcon /></Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="New folder" title="New folder" disabled={disabled} onClick={() => startNew('folder')}><FolderPlusIcon /></Button>
        </div>
      </div>
      <div
        ref={list}
        id="code-file-tree"
        role="tree"
        aria-label="Files"
        className={cn('max-h-64 overflow-auto py-1 md:max-h-none md:flex-1', !shownOnNarrowScreens && 'hidden md:block')}
      >
        {naming !== null && naming.kind !== 'rename' && naming.parentPath === '' && nameField(1)}
        {rows.map((row, index) => {
          const { node, level } = row
          if (naming?.kind === 'rename' && naming.path === node.path) return nameField(level)
          const isFolder = node.kind === 'folder'
          const isMain = node.path === folder.mainPath
          const isChanged = changedPaths.has(node.path)
          const isEmpty = isFolder && node.children.length === 0
          const expanded = isFolder && !collapsed.has(node.path)
          const description = [node.name, isEmpty ? 'empty folder' : isFolder ? 'folder' : null, isMain ? 'main file' : null, isChanged ? 'unsaved changes' : null]
          return (
            <div key={node.path}>
              <div
                role="treeitem"
                data-path={node.path}
                aria-label={description.filter((part) => part !== null).join(', ')}
                aria-level={level}
                aria-expanded={isFolder ? expanded : undefined}
                aria-selected={node.path === selectedPath}
                tabIndex={node.path === tabStopPath ? 0 : -1}
                className={cn(
                  'group flex h-7 cursor-default items-center gap-1 pr-1 text-[13px] outline-none select-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-[2px] focus-visible:ring-ring/40 focus-visible:ring-inset',
                  node.path === activePath && 'bg-muted font-semibold',
                )}
                style={{ paddingLeft: `${level * 0.75 - 0.25}rem` }}
                onClick={() => activate(node)}
                onFocus={(event) => { if (event.target === event.currentTarget) setSelectedPath(node.path) }}
                onContextMenu={(event) => {
                  event.preventDefault()
                  if (!disabled) setMenuPath(node.path)
                }}
                onKeyDown={(event) => onRowKeyDown(event, row, index)}
              >
                {isFolder
                  ? (expanded ? <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />)
                  : <span className="w-3.5 shrink-0" />}
                {isFolder ? <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" /> : <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />}
                <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]" title={node.path}>{node.name}</span>
                {isEmpty && <span className="text-[11.5px] text-muted-foreground">empty</span>}
                {isMain && <span className="rounded-sm border border-border px-1 text-[11px] text-muted-foreground">main</span>}
                {isChanged && <span className="text-warning" aria-hidden="true">●</span>}
                {/* React passes clicks in the menu up to the row, although the menu is drawn elsewhere. */}
                <span onClick={(event) => event.stopPropagation()}>
                  <DropdownMenu open={menuPath === node.path} onOpenChange={(open) => setMenuPath(open ? node.path : null)}>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="ghost" size="icon-xs" className="opacity-60 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Actions for ${node.name}`} disabled={disabled} tabIndex={-1}>
                        <EllipsisIcon />
                      </Button>
                    </DropdownMenuTrigger>
                    {/* Radix would hand focus back to this button, taking it from the name field. */}
                    <DropdownMenuContent align="start" onCloseAutoFocus={(event) => event.preventDefault()}>
                      {isFolder && (
                        <DropdownMenuItem onSelect={() => { setSelectedPath(node.path); setExpanded(node.path, true); setNaming({ kind: 'file', parentPath: node.path, value: `${node.path}/`, problem: '' }) }}>
                          New file here
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onSelect={() => startRename(node.path)}>Rename</DropdownMenuItem>
                      {!isFolder && !isMain && level === 1 && <DropdownMenuItem onSelect={() => onSetMain(node.path)}>Set as main file</DropdownMenuItem>}
                      <DropdownMenuItem variant="destructive" onSelect={() => onDelete(node.path)}>Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </span>
              </div>
              {naming !== null && naming.kind !== 'rename' && naming.parentPath === node.path && nameField(level + 1)}
            </div>
          )
        })}
        {rows.length === 0 && naming === null && <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">No files yet.</p>}
      </div>
    </div>
  )
}
