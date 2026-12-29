import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { listComponentDrawings } from '@/api/client'
import type { ComponentDrawing } from '@/api/types'

/** Every component's own drawing, by component ID. Empty until loaded: diagrams work without them. */
export function useComponentDrawings(): ReadonlyMap<string, ComponentDrawing> {
  const { data } = useQuery({ queryKey: ['component-drawings'], queryFn: listComponentDrawings })
  return useMemo(() => new Map((data ?? []).map((drawing) => [drawing.component_id, drawing])), [data])
}
