import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test } from 'vitest'
import type { Settings } from '@/api/types'
import { apiError, json, mockApi } from '@/test/mockApi'
import { renderWithProviders } from '@/test/renderWithProviders'
import { SettingsPage } from './SettingsPage'

function makeSettings(ai: Partial<Settings['ai']> = {}): Settings {
  return {
    ai: {
      provider: '',
      providers: [
        { id: 'anthropic', models: ['claude-small', 'claude-large'], masked_key: '', model: '' },
        { id: 'openai', models: ['gpt-small', 'gpt-large'], masked_key: '', model: '' },
        { id: 'gemini', models: ['gemini-small', 'gemini-large'], masked_key: '', model: '' },
      ],
      ...ai,
    },
    about: { version: '0.1.0', copyright: '© 2026 Joshua Figueroa', licence: 'AGPL-3.0', source_url: 'https://example.com/source' },
  }
}

const withAnthropic = makeSettings({
  provider: 'anthropic',
  providers: [
    { id: 'anthropic', models: ['claude-small', 'claude-large'], masked_key: '••••••••wxyz', model: 'claude-large' },
    { id: 'openai', models: ['gpt-small', 'gpt-large'], masked_key: '', model: '' },
    { id: 'gemini', models: ['gemini-small', 'gemini-large'], masked_key: '', model: '' },
  ],
})

let api: ReturnType<typeof mockApi>
beforeEach(() => { api = mockApi() })

async function choose(provider: string) {
  await userEvent.click(await screen.findByRole('combobox', { name: 'Provider' }))
  await userEvent.click(await screen.findByRole('option', { name: provider }))
}

function modelSelect() {
  return screen.getByRole('combobox', { name: 'Model' })
}

async function chooseModel(model: string) {
  await userEvent.click(modelSelect())
  await userEvent.click(await screen.findByRole('option', { name: model }))
}

test('shows the version, copyright, licence and where to get the source', async () => {
  api.on('GET', '/api/settings', json(makeSettings()))
  renderWithProviders(<SettingsPage />)
  expect(await screen.findByText('0.1.0')).toBeInTheDocument()
  expect(screen.getByText('© 2026 Joshua Figueroa')).toBeInTheDocument()
  expect(screen.getByText('AGPL-3.0')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Source code' })).toHaveAttribute('href', 'https://example.com/source')
})

test('starts off, then saves a provider with its key and clears the key field', async () => {
  api.on('GET', '/api/settings', json(makeSettings()))
  api.on('PUT', '/api/settings/ai', json(withAnthropic))
  renderWithProviders(<SettingsPage />)
  expect(await screen.findByRole('combobox', { name: 'Provider' })).toHaveTextContent('Off')
  expect(screen.queryByLabelText('API key')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

  await choose('Anthropic Claude')
  const key = screen.getByLabelText('API key')
  expect(key).toHaveAttribute('type', 'password')
  expect(modelSelect()).toHaveTextContent('claude-small')
  await userEvent.type(key, 'synthetic-key')
  await chooseModel('claude-large')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))

  expect(await screen.findByText('Settings saved.')).toBeInTheDocument()
  expect(api.calls('PUT', '/api/settings/ai')[0]?.body).toEqual({ provider: 'anthropic', api_key: 'synthetic-key', model: 'claude-large' })
  expect(screen.getByLabelText('API key')).toHaveValue('')
  expect(screen.getByText(/A key is saved/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
})

test('switching provider shows its own model and never carries a typed key across', async () => {
  api.on('GET', '/api/settings', json(withAnthropic))
  renderWithProviders(<SettingsPage />)
  expect(await screen.findByRole('combobox', { name: 'Model' })).toHaveTextContent('claude-large')
  await userEvent.type(screen.getByLabelText('API key'), 'anthropic-only')
  await choose('OpenAI')
  expect(screen.getByLabelText('API key')).toHaveValue('')
  expect(modelSelect()).toHaveTextContent('gpt-small')
  expect(screen.queryByText(/A key is saved/)).not.toBeInTheDocument()
})

test('turns AI off without sending a key or model', async () => {
  api.on('GET', '/api/settings', json(withAnthropic))
  api.on('PUT', '/api/settings/ai', json(makeSettings()))
  renderWithProviders(<SettingsPage />)
  await choose('Off')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(api.calls('PUT', '/api/settings/ai')[0]?.body).toEqual({ provider: '', api_key: '', model: '' }))
})

test('shows the server\'s field errors and keeps what was typed', async () => {
  api.on('GET', '/api/settings', json(makeSettings()))
  api.on('PUT', '/api/settings/ai', apiError(422, 'validation_failed', 'Settings are invalid', { fields: { api_key: 'is required' } }))
  renderWithProviders(<SettingsPage />)
  await choose('OpenAI')
  await chooseModel('gpt-large')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('API key is required')
  expect(screen.getByLabelText('API key')).toBeInvalid()
  expect(modelSelect()).toHaveTextContent('gpt-large')
})

test('asks before removing a saved key', async () => {
  const removeUrl = '/api/settings/ai/providers/anthropic/key'
  api.on('GET', '/api/settings', json(withAnthropic))
  api.on('DELETE', removeUrl, json(makeSettings({ provider: 'anthropic' })))
  renderWithProviders(<SettingsPage />)
  await userEvent.click(await screen.findByRole('button', { name: 'Remove key' }))
  expect(api.calls('DELETE', removeUrl)).toHaveLength(0)
  await userEvent.click(await screen.findByRole('button', { name: 'Remove key' }))
  await waitFor(() => expect(screen.queryByText(/A key is saved/)).not.toBeInTheDocument())
  expect(api.calls('DELETE', removeUrl)).toHaveLength(1)
})

test('allows retrying a failed load', async () => {
  api.on('GET', '/api/settings', apiError(500, 'internal', 'Broken'))
  renderWithProviders(<SettingsPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load settings.')
  api.on('GET', '/api/settings', json(makeSettings()))
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('combobox', { name: 'Provider' })).toBeInTheDocument()
})

test.each(['', 'gpt-small'])('shows the masked key and the default model in use when the saved model is "%s"', async (model) => {
  api.on('GET', '/api/settings', json(makeSettings({
    provider: 'openai',
    providers: [{ id: 'openai', models: ['gpt-small', 'gpt-large'], masked_key: '••••••••wxyz', model }],
  })))
  renderWithProviders(<SettingsPage />)
  const key = await screen.findByLabelText('API key')
  // A placeholder, so the mask can never be saved as the key.
  expect(key).toHaveAttribute('placeholder', '••••••••wxyz')
  expect(key).toHaveValue('')
  expect(modelSelect()).toHaveTextContent('gpt-small')
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
})

test('saves the default model as blank so it follows later changes to the default', async () => {
  api.on('GET', '/api/settings', json(withAnthropic))
  api.on('PUT', '/api/settings/ai', json(makeSettings({ provider: 'anthropic' })))
  renderWithProviders(<SettingsPage />)
  await screen.findByRole('combobox', { name: 'Model' })
  await chooseModel('claude-small')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(api.calls('PUT', '/api/settings/ai')[0]?.body).toEqual({ provider: 'anthropic', api_key: '', model: '' }))
  expect(await screen.findByText('Settings saved.')).toBeInTheDocument()
  expect(modelSelect()).toHaveTextContent('claude-small')
})
