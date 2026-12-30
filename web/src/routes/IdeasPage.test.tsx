import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IdeasPage } from './IdeasPage'
import { renderWithProviders } from '@/test/renderWithProviders'

const fetchAPI = vi.fn<typeof fetch>()
const idea = {
  id: 'garden',
  title: 'Garden base station', description: 'Read a sensor on your bench.', difficulty: 'beginner',
  owned_parts: [{ component_id: 'component-1', category: 'microcontroller', name: 'Board', quantity: 2 }],
  purchases: [{ name: 'LED', quantity: 1 }],
}

const requests = vi.fn<typeof fetch>()
const historyRead = vi.fn<typeof fetch>()
const batch = { id: 'batch', created_at: '2026-12-28T00:00:00Z', inventory_limited: false, ideas: [idea] }
const ready = { available: true, provider: 'anthropic', has_stock: true }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function visit(status: unknown = ready) {
  requests.mockResolvedValueOnce(json(status))
  renderWithProviders(<IdeasPage />)
}

function submissions() {
  return requests.mock.calls.filter(([url]) => url === '/api/ideas/generate')
}

beforeEach(() => {
  fetchAPI.mockReset()
  requests.mockReset()
  historyRead.mockReset().mockImplementation(async () => json({ generations: [batch] }))
  fetchAPI.mockImplementation((url, init) => {
    if (String(url).startsWith('/api/ideas/history') && (!init?.method || init.method === 'GET')) {
      return historyRead(url, init)
    }
    return requests(url, init)
  })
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
    expect(await screen.findByText(idea.title)).toBeInTheDocument()
    expect(submissions()).toHaveLength(0)
  })

  it('links to adding a component when stock is empty', async () => {
    visit({ ...ready, has_stock: false })
    expect(await screen.findByRole('link', { name: 'Add component' })).toHaveAttribute('href', '/components/new')
    expect(await screen.findByText(idea.title)).toBeInTheDocument()
    expect(submissions()).toHaveLength(0)
  })

  it('allows retrying a failed status read without generating', async () => {
    requests.mockRejectedValueOnce(new Error('synthetic internal detail')).mockResolvedValueOnce(json(ready))
    renderWithProviders(<IdeasPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not check Ideas status')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Generate ideas' })).toBeEnabled()
    expect(await screen.findByText(idea.title)).toBeInTheDocument()
    expect(submissions()).toHaveLength(0)
  })

  it('prevents duplicate submissions, renders cards and requires a click to regenerate', async () => {
    historyRead.mockResolvedValueOnce(json({ generations: [] }))
    visit()
    let resolveResponse: (response: Response) => void = () => undefined
    requests.mockImplementationOnce(() => new Promise((resolve) => { resolveResponse = resolve }))
    const button = await screen.findByRole('button', { name: 'Generate ideas' })
    expect(screen.getByText('Anthropic Claude').closest('p')).toHaveTextContent(/part number/)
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
    expect(screen.getByRole('button', { name: 'Generate ideas' })).toBeDisabled()
    const generated = {
      ...batch, inventory_limited: true,
      ideas: [{ ...idea, owned_parts: [{ ...idea.owned_parts[0], quantity: 1 }], purchases: [{ name: 'LED', quantity: 2 }] }],
    }
    historyRead.mockImplementation(async () => json({ generations: [generated] }))
    resolveResponse(json(generated))
    expect(await screen.findByRole('heading', { name: 'Garden base station' })).toBeInTheDocument()
    expect(screen.getByText('Read a sensor on your bench.')).toBeInTheDocument()
    expect(screen.getByText('Beginner')).toBeInTheDocument()
    // The card counts the parts. The popup lists them.
    expect(screen.getByText('1 owned part · 1 to buy')).toBeInTheDocument()
    expect(screen.queryByText('Board')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Garden base station' }))
    const details = await screen.findByRole('dialog', { name: 'Garden base station' })
    expect(details).toHaveTextContent('Read a sensor on your bench.')
    expect(within(details).getByText('Board')).toBeInTheDocument()
    expect(within(details).getByText('LED')).toBeInTheDocument()
    expect(within(details).getByText('×2')).toBeInTheDocument()
    fireEvent.click(within(details).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText(/80 components/)).toHaveTextContent('24 KiB')
    expect(submissions()).toHaveLength(1)
    requests.mockResolvedValueOnce(json({ inventory_limited: false, ideas: [] }))
    fireEvent.click(screen.getByRole('radio', { name: 'Allow 1 extra part' }))
    fireEvent.click(screen.getByRole('button', { name: 'Generate again' }))
    expect(await screen.findByText(/No usable ideas/)).toBeInTheDocument()
    expect(screen.getByText(idea.title)).toBeInTheDocument()
    expect(submissions()[1]?.[1]?.body).toBe(JSON.stringify({ mood: 'garden', max_extra_parts: 1 }))
  })

  it('defaults to owned parts, gives a safe error and allows explicit retry', async () => {
    visit()
    requests.mockResolvedValueOnce(json({ error: { code: 'provider_key_rejected', message: 'The provider rejected the API key. Check it in Settings' } }, 502))
    const button = await screen.findByRole('button', { name: 'Generate ideas' })
    expect(screen.getByRole('radio', { name: 'Only parts I own' })).toBeChecked()
    fireEvent.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('The provider rejected the API key')
    expect(screen.getByText(idea.title)).toBeInTheDocument()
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

  it('retries history and returns from older batches to the latest after generation', async () => {
    const older = { ...batch, id: 'older', ideas: [{ ...idea, title: 'Old idea' }] }
    const latest = { ...batch, id: 'new', ideas: [{ ...idea, title: 'New idea' }] }
    let generated = false
    historyRead.mockRejectedValueOnce(new Error('offline')).mockImplementation(async (url) =>
      String(url).includes('before=batch')
        ? json({ generations: [older] })
        : json({ generations: generated ? [latest, batch] : [batch], next_cursor: 'batch' }))
    visit()
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Older' }))
    expect(await screen.findByText('Old idea')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Newer' }))
    expect(await screen.findByText(idea.title)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Older' }))
    expect(await screen.findByText('Old idea')).toBeInTheDocument()
    requests.mockImplementationOnce(async () => {
      generated = true
      return json(latest)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Generate ideas' }))
    expect(await screen.findByText('New idea')).toBeInTheDocument()
    expect(screen.getByText(idea.title)).toBeInTheDocument()
    expect(screen.queryByText('Old idea')).not.toBeInTheDocument()
    expect(fetchAPI.mock.calls.some(([url]) => url === '/api/projects')).toBe(false)
  })

  it('confirms deletion, allows retry and removes only the selected idea', async () => {
    const sibling = { ...idea, id: 'timer', title: 'Timer' }
    historyRead.mockResolvedValueOnce(json({ generations: [{ ...batch, ideas: [idea, sibling] }] }))
    visit()
    fireEvent.click(await screen.findByRole('button', { name: idea.title }))
    const remove = await screen.findByRole('button', { name: 'Delete idea' })
    async function answer(button: string) {
      fireEvent.click(remove)
      const question = await screen.findByRole('alertdialog', { name: `Delete ${idea.title}?` })
      fireEvent.click(within(question).getByRole('button', { name: button }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    }
    await answer('Keep idea')
    expect(requests.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
    requests.mockRejectedValueOnce(new Error('offline'))
    await answer('Delete idea')
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete idea')
    historyRead.mockResolvedValueOnce(json({ generations: [{ ...batch, ideas: [sibling] }] }))
    requests.mockResolvedValueOnce(new Response(null, { status: 204 }))
    await answer('Delete idea')
    await waitFor(() => expect(screen.queryByText(idea.title)).not.toBeInTheDocument())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('Timer')).toBeInTheDocument()
    expect(requests).toHaveBeenLastCalledWith('/api/ideas/history/batch/ideas/garden', expect.objectContaining({ method: 'DELETE' }))
  })

  describe('Save as project', () => {
    async function historicalSave() {
      visit()
      fireEvent.click(await screen.findByRole('button', { name: idea.title }))
      return screen.findByRole('button', { name: 'Save as project' })
    }

    it('copies the idea into a project and opens it', async () => {
      const save = await historicalSave()
      let resolveSave: (response: Response) => void = () => undefined
      requests.mockImplementationOnce(() => new Promise((resolve) => { resolveSave = resolve }))
      fireEvent.click(save)
      fireEvent.click(save)
      await waitFor(() => expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled())
      const saves = requests.mock.calls.filter(([url]) => url === '/api/projects')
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
      const save = await historicalSave()
      requests.mockResolvedValueOnce(json({ error: { code: 'validation_failed', message: 'Project data is invalid', fields: { 'parts[0].component_id': 'is no longer in your inventory' } } }, 422))
      fireEvent.click(save)
      expect(await screen.findByRole('alert')).toHaveTextContent('Board is no longer in your inventory. Generate ideas again')
      expect(screen.getByRole('button', { name: 'Save as project' })).toBeEnabled()
    })
  })
})
