import { useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError } from '@/api/client'
import type { Project, ProjectDifficulty } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { difficultyLabels, errorMessage } from '@/lib/projectLabels'
import { useWorkshopDraft } from '@/lib/workshopDrafts'

interface ProjectDetailsFormProps {
  project: Project
  disabled: boolean
  onSave: (details: { title: string; description: string; difficulty: ProjectDifficulty }) => Promise<void>
  onCancel: () => void
}

// The select can't hold an empty value, so "not set" gets a name of its own.
const noDifficulty = 'none'
const difficulties: ProjectDifficulty[] = ['', 'beginner', 'intermediate', 'advanced']

/** Stands in for the project page's header while its title, description and difficulty are edited. */
export function ProjectDetailsForm({ project, disabled, onSave, onCancel }: ProjectDetailsFormProps) {
  const [title, setTitle] = useState(project.title)
  const [description, setDescription] = useState(project.description)
  const [difficulty, setDifficulty] = useState<ProjectDifficulty>(project.difficulty)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')

  useWorkshopDraft(title !== project.title || description !== project.description || difficulty !== project.difficulty, {
    save: () => onSave({ title: title.trim(), description: description.trim(), difficulty }),
    discard: onCancel,
  })

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFieldErrors({})
    setFormError('')
    try {
      await onSave({ title: title.trim(), description: description.trim(), difficulty })
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length > 0) setFieldErrors(error.fields)
      else setFormError(errorMessage(error, 'Unable to save the project'))
    }
  }

  return (
    <form className="mt-3 animate-appear space-y-4 pb-2" onSubmit={submit}>
      <div className="space-y-1.5">
        <Label htmlFor="project-title">Title</Label>
        <Input
          id="project-title"
          // Sized like the page title it replaces, but smaller on phones so more of it fits on the one line.
          className="h-auto text-[18px] leading-[1.1] font-[750] tracking-[-0.025em] font-stretch-[112%] sm:text-[30px]"
          autoFocus
          required
          maxLength={80}
          value={title}
          aria-invalid={Boolean(fieldErrors.title)}
          onChange={(event) => setTitle(event.currentTarget.value)}
        />
        {fieldErrors.title && <p className="text-[13px] text-destructive" role="alert">Title {fieldErrors.title}</p>}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="project-description">Description</Label>
        <Textarea
          id="project-description"
          className="max-w-prose text-[15px]"
          maxLength={2000}
          value={description}
          aria-invalid={Boolean(fieldErrors.description)}
          onChange={(event) => setDescription(event.currentTarget.value)}
        />
        {fieldErrors.description && <p className="text-[13px] text-destructive" role="alert">Description {fieldErrors.description}</p>}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="project-difficulty">Difficulty</Label>
        <Select
          value={difficulty || noDifficulty}
          onValueChange={(value) => setDifficulty(value === noDifficulty ? '' : value as ProjectDifficulty)}
        >
          <SelectTrigger className="w-full sm:w-56" id="project-difficulty">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            {difficulties.map((value) => (
              <SelectItem key={value || noDifficulty} value={value || noDifficulty}>{difficultyLabels[value]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {formError && <p className="text-[13px] text-destructive" role="alert">{formError}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={disabled}>Save details</Button>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}
