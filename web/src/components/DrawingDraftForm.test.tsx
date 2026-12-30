import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import type { FritzingDrawingDraft } from '@/api/types'
import { apiError, json, mockApi } from '@/test/mockApi'
import { renderWithProviders } from '@/test/renderWithProviders'
import { DrawingDraftForm } from './DrawingDraftForm'

const draftsUrl = '/api/fritzing/drawing-drafts'
const draft: FritzingDrawingDraft = {
  kind: 'drawn',
  title: 'Battery holder', width: 340, height: 302, width_mm: 90, height_mm: 80, size_confirmed: false,
  pins: [{ name: '+', x: 340, y: 38 }, { name: '-', x: 340, y: 264 }], svg: 'PHN2Zy8+', archive: 'emlw',
  unconfirmed: ['Which lead is on top.'], sources: [{ title: 'Listing', url: 'https://example.com/holder' }], source_notes: 'Sources',
}

afterEach(() => vi.unstubAllGlobals())

function open(webResearch = true) {
  const api = mockApi()
  api.on('GET', '/api/fritzing/drawing-draft-status', json({ available: true, provider: webResearch ? 'anthropic' : 'openai', web_research: webResearch }))
  const onCreate = vi.fn()
  const onUsePublished = vi.fn()
  const view = renderWithProviders(
    <DrawingDraftForm details={{ name: 'Battery holder', manufacturer: '', partNumber: '' }} saving={false} replacing={false} onBack={vi.fn()} onReviewDownload={vi.fn()} onCreate={onCreate} onUsePublished={onUsePublished} />,
  )
  return { api, onCreate, onUsePublished, view }
}

test('draws from the name alone, then lets the estimated size be corrected before use', async () => {
  const { api, onCreate } = open()
  api.on('POST', draftsUrl, json(draft))
  await userEvent.click(await screen.findByRole('button', { name: 'Find or draw' }))

  expect(await screen.findByRole('img', { name: 'Drawing of Battery holder' })).toBeInTheDocument()
  expect(api.calls('POST', draftsUrl)[0].body).toMatchObject({ name: 'Battery holder', source_notes: '', expected_provider: 'anthropic' })
  expect(screen.getByText('Estimated size.')).toBeInTheDocument()
  expect(screen.getByText('Which lead is on top.')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Listing' })).toHaveAttribute('href', 'https://example.com/holder')

  const { title, width, height, height_mm, pins, svg } = draft
  api.on('POST', `${draftsUrl}/size`, json({ title, width, height, width_mm: 85, height_mm, pins, svg, archive: 'cmVzaXplZA==' }))
  await userEvent.clear(screen.getByLabelText('Width (mm)'))
  await userEvent.type(screen.getByLabelText('Width (mm)'), '85')
  await userEvent.click(screen.getByRole('button', { name: 'Update size' }))
  await waitFor(() => expect(screen.queryByText('Estimated size.')).not.toBeInTheDocument())
  expect(api.calls('POST', `${draftsUrl}/size`)[0].body).toEqual({ archive: 'emlw', width_mm: 85, height_mm: 80 })

  await userEvent.click(screen.getByRole('button', { name: 'Use this drawing' }))
  expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ archive: 'cmVzaXplZA==', width_mm: 85, source_notes: 'Sources' }))
})

const existingPart = { title: 'Holder part', url: 'https://forum.fritzing.org/t/1' }

test('offers a published part first and draws only when asked', async () => {
  const { api, onUsePublished, onCreate } = open()
  const published = { ...draft, kind: 'published', title: 'Forum holder', existing_part: existingPart }
  api.on('POST', draftsUrl, json(published))
  await userEvent.click(await screen.findByRole('button', { name: 'Find or draw' }))

  expect(await screen.findByRole('img', { name: 'Drawing of Forum holder' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Holder part' })).toHaveAttribute('href', existingPart.url)
  expect(api.calls('POST', draftsUrl)[0].body).toMatchObject({ ignore_existing: false })

  api.on('POST', draftsUrl, json(draft))
  await userEvent.click(screen.getByRole('button', { name: 'Draw it with AI instead' }))
  expect(await screen.findByRole('img', { name: 'Drawing of Battery holder' })).toBeInTheDocument()
  expect(api.calls('POST', draftsUrl)[1].body).toMatchObject({ ignore_existing: true })

  await userEvent.click(screen.getByRole('button', { name: 'Back to the Fritzing part' }))
  await userEvent.click(screen.getByRole('button', { name: 'Use this part' }))
  expect(onUsePublished).toHaveBeenCalledWith(published)
  expect(onCreate).not.toHaveBeenCalled()
})

test('links to a published part that could not be downloaded', async () => {
  const { api } = open()
  api.on('POST', draftsUrl, json({ ...draft, existing_part: existingPart }))
  await userEvent.click(await screen.findByRole('button', { name: 'Find or draw' }))
  expect(await screen.findByText(/couldn't download the Fritzing part/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Holder part' })).toHaveAttribute('href', existingPart.url)
  expect(screen.getByRole('button', { name: 'Review a downloaded .fzpz' })).toBeInTheDocument()
})

test('keeps what was typed when drawing fails or is stopped', async () => {
  const { api } = open()
  await userEvent.type(await screen.findByLabelText('Link or notes (optional)'), 'four slots')
  api.on('POST', draftsUrl, apiError(504, 'ai_timeout', 'Researching and drawing this part took too long'))
  await userEvent.click(await screen.findByRole('button', { name: 'Find or draw' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('took too long')

  api.on('POST', draftsUrl, () => new Promise<Response>((_, reject) => {
    const signal = vi.mocked(fetch).mock.lastCall?.[1]?.signal
    signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
  }))
  await userEvent.click(screen.getByRole('button', { name: 'Find or draw' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Stop' }))
  expect(await screen.findByLabelText('Link or notes (optional)')).toHaveValue('four slots')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('says what to supply when the provider cannot search the web', async () => {
  open(false)
  expect(await screen.findByText(/can't search the web through OpenAI/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Draw' })).toBeEnabled()
})
