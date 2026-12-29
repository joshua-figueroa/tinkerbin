import { XIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

interface CodeEditorTabsProps {
  openPaths: string[]
  activePath: string | null
  changedPaths: ReadonlySet<string>
  onSelect: (path: string) => void
  onClose: (path: string) => void
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** The files open in the code editor, one tab each. */
export function CodeEditorTabs({ openPaths, activePath, changedPaths, onSelect, onClose }: CodeEditorTabsProps) {
  return (
    <div role="tablist" aria-label="Open files" className="flex h-9 shrink-0 overflow-x-auto border-b border-border bg-header">
      {openPaths.map((path) => {
        const active = path === activePath
        return (
          <div key={path} className={cn('flex shrink-0 items-center border-r border-border', active ? 'bg-card' : 'text-muted-foreground')}>
            <button
              type="button"
              role="tab"
              aria-selected={active}
              title={path}
              className="h-full rounded-sm pr-1 pl-3 font-mono text-[12.5px] outline-none focus-visible:ring-[2px] focus-visible:ring-ring/40 focus-visible:ring-inset"
              onClick={() => onSelect(path)}
            >
              {nameOf(path)}
              {changedPaths.has(path) && (
                <>
                  <span className="ml-1 text-warning" aria-hidden="true">●</span>
                  <span className="sr-only"> (unsaved changes)</span>
                </>
              )}
            </button>
            <button
              type="button"
              aria-label={`Close ${nameOf(path)}`}
              className="mr-1 rounded-sm p-0.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-[2px] focus-visible:ring-ring/40"
              onClick={() => onClose(path)}
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
