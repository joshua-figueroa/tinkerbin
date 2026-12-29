import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import { CheckIcon, ChevronDownIcon } from 'lucide-react'
import { listComponents } from '@/api/client'
import type { Component } from '@/api/types'
import { LoadingStatus } from '@/components/LoadingStatus'
import { Input } from '@/components/ui/input'

interface LocationInputProps {
  id: string
  value: string
  onChange: (location: string) => void
  invalid?: boolean
}

function distinctLocations(components: Component[]): string[] {
  const locations = new Set(components.flatMap((component) => component.stock.map((line) => line.location)).filter(Boolean))
  return [...locations].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

/**
 * A text field that also lists the locations already in use. Any text is allowed, so a new
 * location is added by typing it. If the locations can't be loaded it is a plain text field.
 */
export function LocationInput({ id, value, onChange, invalid = false }: LocationInputProps) {
  const [open, setOpen] = useState(false)
  // Opening the list shows every location, even with one filled in. Only typing narrows it.
  const [typedSinceOpening, setTypedSinceOpening] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState(-1)
  const listRef = useRef<HTMLUListElement>(null)
  const componentsQuery = useQuery({
    queryKey: ['components', '', undefined],
    queryFn: () => listComponents(),
    select: distinctLocations,
  })

  const locations = componentsQuery.data ?? []
  const typedText = value.trim().toLowerCase()
  const options = typedSinceOpening
    ? locations.filter((location) => location.toLowerCase().includes(typedText))
    : locations
  const listVisible = open && options.length > 0
  const highlighted = listVisible ? options[highlightedIndex] : undefined
  const listId = `${id}-options`

  useEffect(() => {
    listRef.current?.children[highlightedIndex]?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIndex])

  function openWithEveryLocation() {
    setOpen(true)
    setTypedSinceOpening(false)
    setHighlightedIndex(-1)
  }

  function choose(location: string) {
    onChange(location)
    setOpen(false)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!listVisible) {
        openWithEveryLocation()
      } else if (event.key === 'ArrowDown') {
        setHighlightedIndex((highlightedIndex + 1) % options.length)
      } else {
        setHighlightedIndex(highlightedIndex <= 0 ? options.length - 1 : highlightedIndex - 1)
      }
    } else if (event.key === 'Enter' && highlighted !== undefined) {
      // Choosing from the list must not also submit the form.
      event.preventDefault()
      choose(highlighted)
    } else if (event.key === 'Escape' && listVisible) {
      event.preventDefault()
      setOpen(false)
    }
  }

  return (
    <div className="relative">
      <Input
        id={id}
        className="pr-8 font-mono text-[13px]"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={listVisible}
        aria-controls={listVisible ? listId : undefined}
        aria-activedescendant={highlighted === undefined ? undefined : `${listId}-${highlightedIndex}`}
        aria-invalid={invalid}
        autoComplete="off"
        maxLength={120}
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value)
          setOpen(true)
          setTypedSinceOpening(true)
          setHighlightedIndex(-1)
        }}
        onClick={() => { if (!listVisible) openWithEveryLocation() }}
        onKeyDown={handleKeyDown}
        onBlur={() => setOpen(false)}
      />
      {open && componentsQuery.isPending && (
        <div className="absolute inset-x-0 top-full z-50 mt-1 rounded-lg border border-border bg-popover text-popover-foreground">
          <LoadingStatus label="Loading locations…" className="px-2.5 py-1 text-[13px]" />
        </div>
      )}
      {locations.length > 0 && (
        <ChevronDownIcon aria-hidden className="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2 text-muted-foreground" />
      )}
      {listVisible && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Existing locations"
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded-lg border border-border bg-popover text-popover-foreground"
          // Keeps focus in the text field, so pressing the mouse here doesn't close the list.
          onMouseDown={(event) => event.preventDefault()}
        >
          {options.map((location, index) => (
            <li
              key={location}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={location === value}
              className={cn(
                'relative cursor-default rounded-md py-1 pr-8 pl-2.5 font-mono text-[13px] wrap-break-word select-none',
                index === highlightedIndex && 'bg-accent text-accent-foreground',
              )}
              onMouseEnter={() => setHighlightedIndex(index)}
              onClick={() => choose(location)}
            >
              {location}
              {location === value && <CheckIcon aria-hidden className="absolute top-1.5 right-2 size-4" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
