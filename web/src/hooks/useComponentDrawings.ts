import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { listComponentDrawings } from '@/api/client'
import type { ComponentDrawing } from '@/api/types'

const componentDrawingsQuery = { queryKey: ['component-drawings'], queryFn: listComponentDrawings }

/** Every component's own drawing, by component ID. Empty until loaded: diagrams work without them. */
export function useComponentDrawings(): ReadonlyMap<string, ComponentDrawing> {
  const { data } = useQuery(componentDrawingsQuery)
  return useMemo(() => new Map((data ?? []).map((drawing) => [drawing.component_id, drawing])), [data])
}

/** Whether a component absent from `useComponentDrawings` is known to have no drawing. */
export function useComponentDrawingsLoaded(): boolean {
  return useQuery(componentDrawingsQuery).isSuccess
}
