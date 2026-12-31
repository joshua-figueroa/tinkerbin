import { Archive, LayoutGrid, List } from 'lucide-react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isComponentListView } from '@/lib/componentListView'
import type { ComponentListView } from '@/lib/componentListView'

interface ComponentViewSwitcherProps {
  view: ComponentListView
  onChange: (view: ComponentListView) => void
}

const itemClassName = [
  'h-9 w-9 bg-card hover:bg-muted',
  'data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground',
  'data-[state=on]:hover:bg-primary data-[state=on]:hover:text-primary-foreground',
].join(' ')

export function ComponentViewSwitcher({ view, onChange }: ComponentViewSwitcherProps) {
  function handleValueChange(nextView: string) {
    // Radix reports an empty string when the selected button is pressed again. One view is always on.
    if (isComponentListView(nextView)) onChange(nextView)
  }

  return (
    <ToggleGroup
      type="single"
      variant="outline"
      spacing={0}
      aria-label="View as"
      className="flex-none"
      value={view}
      onValueChange={handleValueChange}
    >
      <ToggleGroupItem className={itemClassName} value="list" aria-label="List" title="List">
        <List aria-hidden="true" />
      </ToggleGroupItem>
      <ToggleGroupItem className={itemClassName} value="icons" aria-label="Icons" title="Icons">
        <LayoutGrid aria-hidden="true" />
      </ToggleGroupItem>
      <ToggleGroupItem className={itemClassName} value="drawers" aria-label="Drawers" title="Drawers">
        <Archive aria-hidden="true" />
      </ToggleGroupItem>
    </ToggleGroup>
  )
}
