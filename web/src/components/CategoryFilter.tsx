import { isCategory } from '@/api/types'
import type { Category } from '@/api/types'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { CategoryBand } from './CategoryBand'

interface CategoryFilterProps {
  categories: Category[]
  value: Category | undefined
  onChange: (category: Category | undefined) => void
  /** How many kinds of part each chip would show. Leave it out and the chips carry no counts. */
  counts?: Partial<Record<Category, number>>
}

const allCategoriesValue = 'all'

const chipClassName = [
  'h-7 min-w-0 gap-[7px] overflow-hidden border-border bg-card text-[13px] font-normal',
  'hover:bg-muted',
  'data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:font-semibold data-[state=on]:text-primary-foreground',
  'data-[state=on]:hover:bg-primary data-[state=on]:hover:text-primary-foreground',
].join(' ')

/**
 * The category chips above the inventory list: legend and filter in one. One chip is selected at
 * a time, and choosing the active category again returns to "All".
 */
export function CategoryFilter({ categories, value, onChange, counts }: CategoryFilterProps) {
  function handleValueChange(nextValue: string) {
    // Radix reports an empty string when the selected chip is pressed again.
    onChange(isCategory(nextValue) ? nextValue : undefined)
  }

  let countOfAll = 0
  for (const category of categories) countOfAll += counts?.[category] ?? 0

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
      <ToggleGroupItem
        className={`${chipClassName} px-2.5`}
        value={allCategoriesValue}
        aria-label={counts && chipLabel('All', countOfAll)}
      >
        All
        {counts && <ChipCount count={countOfAll} />}
      </ToggleGroupItem>
      {categories.map((category) => {
        const count = counts?.[category] ?? 0
        // A chip that would show nothing is dimmed, unless it is the one selected.
        const dimmed = counts !== undefined && count === 0 && category !== value
        return (
          <ToggleGroupItem
            className={`${chipClassName} pr-2.5 pl-0 ${dimmed ? 'text-muted-foreground' : ''}`}
            key={category}
            value={category}
            aria-label={counts && chipLabel(category, count)}
          >
            <CategoryBand category={category} />
            {category}
            {counts && <ChipCount count={count} />}
          </ToggleGroupItem>
        )
      })}
    </ToggleGroup>
  )
}

function ChipCount({ count }: { count: number }) {
  return <span className="font-mono text-[11.5px] tracking-[-0.01em] opacity-65">{count}</span>
}

/** The chip's spoken name once it carries a count, which on screen is only a bare number. */
function chipLabel(name: string, count: number): string {
  return `${name}, ${count} ${count === 1 ? 'kind' : 'kinds'}`
}
