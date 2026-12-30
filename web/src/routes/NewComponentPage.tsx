import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createComponent,
  applyCustomDrawing,
  applyUploadedPartFile,
  drawComponentAsFritzingPart,
  fritzingPartImageUrl,
  importComponentDrawing,
  listCategories,
  previewFritzingPartFile,
} from '@/api/client'
import type { Component, ComponentDrawing, ComponentInput, FritzingDrawingDraft, FritzingPartDrawing } from '@/api/types'
import { BackToComponentsLink } from '@/components/BackToComponentsLink'
import { DrawingPanel } from '@/components/ComponentDrawingPanel'
import type { ReviewedPartFile, ShownDrawing } from '@/components/ComponentDrawingPanel'
import type { DrawingDraftDetails } from '@/components/DrawingDraftForm'
import { ComponentForm } from '@/components/ComponentForm'
import { LoadingStatus } from '@/components/LoadingStatus'
import { PageTitle } from '@/components/PageTitle'
import { Button } from '@/components/ui/button'
import { lastComponentListSearch } from '@/lib/componentListReturn'
import { errorMessage } from '@/lib/projectLabels'

const newFormId = 'new-component-form'

/** A drawing needs a component to belong to, so it is kept here until there is one. */
interface ChosenDrawing extends ShownDrawing {
  saveTo: (componentId: string) => Promise<ComponentDrawing>
}

export function NewComponentPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const categoriesQuery = useQuery({ queryKey: ['categories'], queryFn: listCategories })
  const [drawingDetails, setDrawingDetails] = useState<DrawingDraftDetails>({ name: '', manufacturer: '', partNumber: '' })
  const [chosenDrawing, setChosenDrawing] = useState<ChosenDrawing>()
  const [saving, setSaving] = useState(false)
  const [createdWithoutDrawing, setCreatedWithoutDrawing] = useState<{ component: Component; reason: string }>()

  async function chooseLibraryPart(partId: string, drawing: FritzingPartDrawing) {
    setChosenDrawing({
      drawing,
      source: 'library',
      src: fritzingPartImageUrl(partId),
      saveTo: (componentId) => drawComponentAsFritzingPart(componentId, partId),
    })
  }

  async function importFile(file: File, review?: ReviewedPartFile) {
    const { svg, ...drawing } = review?.drawing ?? await previewFritzingPartFile(file)
    setChosenDrawing({
      drawing,
      source: 'upload',
      sourceNotes: review?.notes,
      src: `data:image/svg+xml;base64,${svg}`,
      saveTo: (componentId) => review
        ? applyUploadedPartFile(componentId, file, review.notes)
        : importComponentDrawing(componentId, file),
    })
  }

  async function chooseCustomDrawing(candidate: FritzingDrawingDraft) {
    setChosenDrawing({
      drawing: candidate,
      source: 'generated',
      sourceNotes: candidate.source_notes,
      src: `data:image/svg+xml;base64,${candidate.svg}`,
      saveTo: (componentId) => applyCustomDrawing(componentId, candidate.archive, candidate.source_notes),
    })
  }

  async function create(input: ComponentInput) {
    setSaving(true)
    try {
      const component = await createComponent(input)
      void queryClient.invalidateQueries({ queryKey: ['components'] })
      if (chosenDrawing) {
        try {
          await chosenDrawing.saveTo(component.id)
        } catch (error) {
          setCreatedWithoutDrawing({ component, reason: errorMessage(error, 'Unable to save the drawing') })
          return
        } finally {
          void queryClient.invalidateQueries({ queryKey: ['component-drawings'] })
        }
      }
      await navigate({ to: '/components' })
    } finally {
      setSaving(false)
    }
  }

  // The form is gone by now: sending it again would only say that the component exists.
  if (createdWithoutDrawing) {
    const { component, reason } = createdWithoutDrawing
    return (
      <section>
        <BackToComponentsLink />
        <PageTitle className="mt-3">{component.name}</PageTitle>
        <p className="mt-4 max-w-prose" role="alert">The component was added, but its drawing was not saved: {reason}</p>
        <Button asChild className="mt-4">
          <Link to="/components/$componentId" params={{ componentId: component.id }}>Open the component to try again</Link>
        </Button>
      </section>
    )
  }

  return (
    <section>
      <BackToComponentsLink />
      <header className="sticky top-0 z-10 -mx-4 flex flex-wrap items-start justify-between gap-x-5 gap-y-2.5 bg-background px-4 py-3">
        <div className="min-w-0 flex-[1_1_12rem]">
          <PageTitle>Add component</PageTitle>
        </div>
        <div className="flex flex-wrap gap-2 max-sm:[&>button]:px-2.5">
          <Button type="button" variant="outline" disabled={saving} onClick={() => void navigate({ to: '/components', search: lastComponentListSearch() })}>Cancel</Button>
          <Button type="submit" form={newFormId} disabled={saving}>
            {saving ? <LoadingStatus label="Saving…" size="inline" instead="Create component" /> : 'Create component'}
          </Button>
        </div>
      </header>
      {categoriesQuery.isPending && <LoadingStatus label="Loading component categories…" className="mb-3 text-[13px]" />}
      {categoriesQuery.error && <p className="mb-3 text-destructive" role="alert">{categoriesQuery.error.message}</p>}
      <div className="mt-4 grid items-start gap-6 md:grid-cols-[310px_minmax(0,1fr)] lg:grid-cols-[400px_minmax(0,1fr)]">
        <div className="min-w-0 md:col-start-2 md:row-start-1">
          <ComponentForm
            categories={categoriesQuery.data ?? []}
            onSubmit={create}
            onInputChange={(input) => setDrawingDetails({
              name: input.name,
              manufacturer: input.manufacturer,
              partNumber: input.part_number,
            })}
            formId={newFormId}
            stockFields="editable"
            hasDrawingDraft={chosenDrawing !== undefined}
            discardDrawingDraft={() => setChosenDrawing(undefined)}
            autoFocusName
          />
        </div>
        <div className="min-w-0 md:col-start-1 md:row-start-1">
          <DrawingPanel
            shown={chosenDrawing}
            searchText={drawingDetails.partNumber.trim() || drawingDetails.name.trim()}
            details={drawingDetails}
            changingLabel="Reading part file…"
            onUse={chooseLibraryPart}
            onImport={importFile}
            onCreate={chooseCustomDrawing}
            onRemove={async () => setChosenDrawing(undefined)}
          />
        </div>
      </div>
    </section>
  )
}
