export const projectTabValues = ['parts', 'wiring', 'code', 'notes'] as const

export type ProjectTab = (typeof projectTabValues)[number]

export const defaultProjectTab: ProjectTab = 'parts'

export function isProjectTab(value: unknown): value is ProjectTab {
  return projectTabValues.some((tab) => tab === value)
}
