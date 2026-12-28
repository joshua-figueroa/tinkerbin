import type { ProjectDifficulty, ProjectStatus } from '@/api/types'

export const statusLabels: Record<ProjectStatus, string> = {
  planned: 'Planned',
  building: 'Building',
  finished: 'Finished',
}

export const difficultyLabels: Record<ProjectDifficulty, string> = {
  '': 'Not set',
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
}

/** The message to show for a failed request. */
export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}
