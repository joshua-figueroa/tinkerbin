import { isCategory } from '@/api/types'
import type { Category } from '@/api/types'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { CategoryBand } from './CategoryBand'

interface CategoryFilterProps {
  categories: Category[]
  value: Category | undefined
  onChange: (category: Category | undefined) => void
}

const allCategoriesValue = 'all'

const chipClassName = [
  'h-7 min-w-0 gap-[7px] overflow-hidden border-border bg-card text-[13px] font-normal',
  'hover:bg-muted',
  'data-[state=on]:border-foreground data-[state=on]:bg-foreground data-[state=on]:text-white',
  'data-[state=on]:hover:bg-foreground data-[state=on]:hover:text-white',
].join(' ')

/**
 * The category chips above the inventory list: legend and filter in one. One chip is selected at
 * a time, and choosing the active category again returns to "All".
 */
export function CategoryFilter({ categories, value, onChange }: CategoryFilterProps) {
  function handleValueChange(nextValue: string) {
    // Radix reports an empty string when the selected chip is pressed again.
    onChange(isCategory(nextValue) ? nextValue : undefined)
  }

  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      spacing={1.5}
      aria-label="Filter by category"
      className="w-full flex-wrap"
      value={value ?? allCategoriesValue}
      onValueChange={handleValueChange}
    >
      <ToggleGroupItem className={`${chipClassName} px-2.5`} value={allCategoriesValue}>
        All
      </ToggleGroupItem>
      {categories.map((category) => (
        <ToggleGroupItem className={`${chipClassName} pr-2.5 pl-0`} key={category} value={category}>
          <CategoryBand category={category} />
          {category}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
