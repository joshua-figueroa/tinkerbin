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
  it.each(['TINKERBIN_IDEAS_PROVIDER', 'ANTHROPIC_API_KEY'])('shows setup for %s', async (setting) => {
    visit({ available: false, missing_setting: setting })
    expect(await screen.findByText(setting)).toBeInTheDocument()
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
    fetchAPI.mockResolvedValueOnce(json({ error: { code: 'provider_key_rejected', message: 'Check the selected provider’s API key and restart Tinkerbin' } }, 502))
    const button = await screen.findByRole('button', { name: 'Generate ideas' })
    expect(screen.getByRole('radio', { name: 'Only parts I own' })).toBeChecked()
    fireEvent.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('Check the selected provider’s API key')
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
})
