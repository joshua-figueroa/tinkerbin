import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IdeasPage } from './IdeasPage'
import { renderWithProviders } from '@/test/renderWithProviders'

const fetchAPI = vi.fn<typeof fetch>()
const ready = { available: true, provider: 'anthropic', has_stock: true }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function visit(status: unknown = ready) {
  fetchAPI.mockResolvedValueOnce(json(status))
  renderWithProviders(<IdeasPage />)
}

function submissions() {
  return fetchAPI.mock.calls.filter(([url]) => url === '/api/ideas/generate')
}

beforeEach(() => {
  fetchAPI.mockReset()
  vi.stubGlobal('fetch', fetchAPI)
})

describe('Project ideas', () => {
  it.each([
    [{ missing_setting: 'provider' }, 'Choose an AI provider and add its API key in Settings.'],
    [{ missing_setting: 'api_key', provider: 'openai' }, 'Add your OpenAI API key in Settings.'],
  ])('points to Settings for %o', async (status, message) => {
    visit({ available: false, ...status })
    const link = await screen.findByRole('link', { name: 'Settings' })
    expect(link).toHaveAttribute('href', '/settings')
    expect(link.closest('p')).toHaveTextContent(message)
    expect(screen.queryByRole('button', { name: 'Generate ideas' })).not.toBeInTheDocument()
    expect(submissions()).toHaveLength(0)
  })

  it('links to adding a component when stock is empty', async () => {
    visit({ ...ready, has_stock: false })
    expect(await screen.findByRole('link', { name: 'Add component' })).toHaveAttribute('href', '/components/new')
    expect(submissions()).toHaveLength(0)
  })

  it('allows retrying a failed status read without generating', async () => {
    fetchAPI.mockRejectedValueOnce(new Error('synthetic internal detail')).mockResolvedValueOnce(json(ready))
    renderWithProviders(<IdeasPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not check Ideas status')
    fireEvent.click(screen.getByRole('button', { name: 'Retry status' }))
    expect(await screen.findByRole('button', { name: 'Generate ideas' })).toBeEnabled()
    expect(submissions()).toHaveLength(0)
  })

  it('prevents duplicate submissions, renders cards and requires a click to regenerate', async () => {
    visit()
    let resolveResponse: (response: Response) => void = () => undefined
    fetchAPI.mockImplementationOnce(() => new Promise((resolve) => { resolveResponse = resolve }))
    const button = await screen.findByRole('button', { name: 'Generate ideas' })
    expect(screen.getByText('Anthropic Claude').closest('p')).toHaveTextContent(/part numbers/)
    expect(submissions()).toHaveLength(0)
    fireEvent.change(screen.getByLabelText('Mood (optional)'), { target: { value: '  garden  ' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Allow up to 2 extra parts' }))
    const form = button.closest('form')
    if (!form) throw new Error('Missing Ideas form')
    fireEvent.submit(form)
    fireEvent.submit(form)
    await waitFor(() => expect(submissions()).toHaveLength(1))
    expect(submissions()[0]?.[1]?.body).toBe(JSON.stringify({ mood: 'garden', max_extra_parts: 2 }))
    expect(await screen.findByRole('status')).toHaveTextContent('Generating ideas')
    expect(screen.getByRole('button', { name: 'Generating ideas' })).toBeDisabled()
    resolveResponse(json({ inventory_limited: true, ideas: [{
      title: 'Garden base station', description: 'Read a sensor on your bench.', difficulty: 'beginner',
      owned_parts: [{ component_id: 'fixture', category: 'microcontroller', name: 'Board', quantity: 1 }],
      purchases: [{ name: 'LED', quantity: 2 }],
    }] }))
    expect(await screen.findByRole('heading', { name: 'Garden base station' })).toBeInTheDocument()
    expect(screen.getByText('Read a sensor on your bench.')).toBeInTheDocument()
    expect(screen.getByText('Beginner')).toBeInTheDocument()
    expect(screen.getByText('Board')).toBeInTheDocument()
    expect(screen.getByText('LED')).toBeInTheDocument()
    expect(screen.getByText('×2')).toBeInTheDocument()
    expect(screen.getByText(/80 components/)).toHaveTextContent('24 KiB')
    expect(submissions()).toHaveLength(1)
    fetchAPI.mockResolvedValueOnce(json({ inventory_limited: false, ideas: [] }))
    fireEvent.click(screen.getByRole('radio', { name: 'Allow 1 extra part' }))
    fireEvent.click(screen.getByRole('button', { name: 'Generate again' }))
    expect(await screen.findByText(/No usable ideas/)).toBeInTheDocument()
    expect(submissions()[1]?.[1]?.body).toBe(JSON.stringify({ mood: 'garden', max_extra_parts: 1 }))
  })

  it('defaults to owned parts, gives a safe error and allows explicit retry', async () => {
    visit()
    fetchAPI.mockResolvedValueOnce(json({ error: { code: 'provider_key_rejected', message: 'The provider rejected the API key. Check it in Settings' } }, 502))
    const button = await screen.findByRole('button', { name: 'Generate ideas' })
    expect(screen.getByRole('radio', { name: 'Only parts I own' })).toBeChecked()
    fireEvent.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('The provider rejected the API key')
    expect(submissions()[0]?.[1]?.body).toBe(JSON.stringify({ max_extra_parts: 0 }))
    expect(screen.getByRole('button', { name: 'Generate again' })).toBeEnabled()
  })

  it('enforces the trimmed mood limit before submitting', async () => {
    visit()
    const mood = await screen.findByLabelText('Mood (optional)')
    fireEvent.change(mood, { target: { value: '🧰'.repeat(201) } })
    expect(screen.getByRole('alert')).toHaveTextContent('200 characters')
    expect(screen.getByRole('button', { name: 'Generate ideas' })).toBeDisabled()
    expect(submissions()).toHaveLength(0)
  })

  describe('Save as project', () => {
    const idea = {
      title: 'Garden base station', description: 'Read a sensor on your bench.', difficulty: 'beginner',
      owned_parts: [{ component_id: 'component-1', category: 'microcontroller', name: 'Board', quantity: 2 }],
      purchases: [{ name: 'LED', quantity: 1 }],
    }

    async function generate() {
      visit()
      fetchAPI.mockResolvedValueOnce(json({ inventory_limited: false, ideas: [idea] }))
      fireEvent.click(await screen.findByRole('button', { name: 'Generate ideas' }))
      return screen.findByRole('button', { name: 'Save as project' })
    }

    it('copies the idea into a project and opens it', async () => {
      const save = await generate()
      let resolveSave: (response: Response) => void = () => undefined
      fetchAPI.mockImplementationOnce(() => new Promise((resolve) => { resolveSave = resolve }))
      fireEvent.click(save)
      fireEvent.click(save)
      await waitFor(() => expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled())
      const saves = fetchAPI.mock.calls.filter(([url]) => url === '/api/projects')
      expect(saves).toHaveLength(1)
      expect(JSON.parse(String(saves[0]?.[1]?.body))).toEqual({
        title: 'Garden base station', description: 'Read a sensor on your bench.', difficulty: 'beginner',
        parts: [{ component_id: 'component-1', quantity: 2 }],
        purchases: [{ name: 'LED', quantity: 1 }],
      })
      resolveSave(json({ id: 'saved-project', title: idea.title, parts: [] }, 201))
      expect(await screen.findByText('Project stub saved-project')).toBeInTheDocument()
    })

    it('says when a part is no longer in the inventory', async () => {
      const save = await generate()
      fetchAPI.mockResolvedValueOnce(json({ error: { code: 'validation_failed', message: 'Project data is invalid', fields: { 'parts[0].component_id': 'is no longer in your inventory' } } }, 422))
      fireEvent.click(save)
      expect(await screen.findByRole('alert')).toHaveTextContent('Board is no longer in your inventory. Generate ideas again')
      expect(screen.getByRole('button', { name: 'Save as project' })).toBeEnabled()
    })
  })
})
