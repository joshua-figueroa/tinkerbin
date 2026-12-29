import { Tabs as TabsPrimitive } from 'radix-ui'
import { useId, useMemo } from 'react'
import { projectTabValues } from '@/lib/projectTabs'
import type { ProjectTab } from '@/lib/projectTabs'
import { readDiagram } from '@/lib/wokwi/diagram'

interface ProjectDrawerTabsProps {
  partCount: number
  diagramText: string
  fileCount: number
  notes: string
  unsaved: Partial<Record<ProjectTab, boolean>>
}

const tabNames: Record<ProjectTab, string> = { parts: 'Parts', wiring: 'Wiring', code: 'Code', notes: 'Notes' }

const drawerClass = [
  'relative -ml-px h-14 cursor-pointer min-w-0 border border-border bg-header px-2.5 text-left text-muted-foreground outline-none first:ml-0 sm:px-4',
  'transition-[height,padding,border-radius,background-color,color] duration-200 ease-out',
  'first:rounded-l-md last:rounded-r-md hover:bg-card hover:text-foreground',
  'focus-visible:z-20 focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/20',
  // The open drawer is pulled out of the row far enough to show its handle, with the band that marks a row of parts.
  'data-[state=active]:z-10 data-[state=active]:h-[4.5rem] data-[state=active]:rounded-b-md data-[state=active]:bg-card data-[state=active]:pb-4 data-[state=active]:text-foreground',
  'before:origin-top before:scale-y-0 before:transition-transform before:duration-200 before:ease-out data-[state=active]:before:scale-y-100',
  'before:absolute before:inset-y-0 before:left-0 before:w-1.5 before:rounded-bl-[3px] first:before:rounded-tl-[3px] before:bg-primary',
  'after:absolute after:bottom-2 after:left-1/2 after:h-1 after:w-10 after:-translate-x-1/2 after:rounded-full after:bg-border after:opacity-0 after:transition-opacity after:duration-100 data-[state=active]:after:opacity-100 data-[state=active]:after:delay-100',
].join(' ')

function countOf(count: number, singular: string): string {
  if (count === 0) return 'Empty'
  return `${count} ${count === 1 ? singular : `${singular}s`}`
}

function wiringContents(diagramText: string): string {
  const reading = readDiagram(diagramText)
  if (reading.kind === 'empty') return 'Empty'
  if (reading.kind !== 'diagram') return 'Has error'
  const { parts, wires } = reading.diagram
  return wires.length > 0 ? countOf(wires.length, 'wire') : countOf(parts.length, 'part')
}

/** The project's tabs, drawn as a row of parts drawers labelled with what each one holds. */
export function ProjectDrawerTabs({ partCount, diagramText, fileCount, notes, unsaved }: ProjectDrawerTabsProps) {
  const idPrefix = useId()
  const wiring = useMemo(() => wiringContents(diagramText), [diagramText])
  const contents: Record<ProjectTab, string> = {
    parts: countOf(partCount, 'part'),
    wiring,
    code: countOf(fileCount, 'file'),
    notes: countOf(notes.match(/\S+/g)?.length ?? 0, 'word'),
  }

  return (
    <TabsPrimitive.List aria-label="Project" className="grid h-[4.5rem] grid-cols-4 items-start">
      {projectTabValues.map((tab) => {
        const contentsId = `${idPrefix}-${tab}`
        return (
          <TabsPrimitive.Trigger key={tab} value={tab} className={drawerClass} aria-describedby={contentsId}>
            <span className="block truncate text-[14px] leading-5 font-semibold">
              {tabNames[tab]}
              {unsaved[tab] && (
                <>
                  <span className="ml-1 text-warning" aria-hidden="true">●</span>
                  <span className="sr-only"> (unsaved changes)</span>
                </>
              )}
            </span>
            {/* Read out as the tab's description, so its name stays short. */}
            <span id={contentsId} aria-hidden="true" className="block truncate font-mono text-[11.5px] leading-4 tracking-[-0.01em] text-muted-foreground">
              {contents[tab]}
            </span>
          </TabsPrimitive.Trigger>
        )
      })}
    </TabsPrimitive.List>
  )
}
