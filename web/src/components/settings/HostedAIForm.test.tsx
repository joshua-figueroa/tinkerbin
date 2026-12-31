import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test } from 'vitest'
import type { AIProviderModels } from '@/api/types'
import { hostedAI, setHostedAI } from '@/api/workshopState'
import { renderWithProviders } from '@/test/renderWithProviders'
import { HostedAIForm } from './HostedAIForm'

const providers: AIProviderModels[] = [
  { id: 'anthropic', models: ['claude-small', 'claude-large'] },
  { id: 'openai', models: ['gpt-small', 'gpt-large'] },
]

beforeEach(() => setHostedAI({ provider: '', model: '', key: '' }))

async function choose(field: string, option: string) {
  await userEvent.click(await screen.findByRole('combobox', { name: field }))
  await userEvent.click(await screen.findByRole('option', { name: option }))
}

test('offers the chosen provider\'s models, starting from its default', async () => {
  renderWithProviders(<HostedAIForm providers={providers} />)
  await choose('Provider', 'OpenAI')
  expect(screen.getByRole('combobox', { name: 'Model' })).toHaveTextContent('gpt-small')
  await userEvent.type(screen.getByLabelText('API key'), 'synthetic-key')
  await userEvent.click(screen.getByRole('button', { name: 'Use this key' }))
  expect(hostedAI()).toEqual({ provider: 'openai', model: '', key: 'synthetic-key' })

  await choose('Model', 'gpt-large')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(hostedAI()).toEqual({ provider: 'openai', model: 'gpt-large', key: 'synthetic-key' })
})

test('replaces a remembered model that is no longer offered with the default', async () => {
  setHostedAI({ provider: 'anthropic', model: 'claude-retired', key: '' })
  renderWithProviders(<HostedAIForm providers={providers} />)
  expect(await screen.findByRole('combobox', { name: 'Model' })).toHaveTextContent('claude-small')
  await userEvent.type(screen.getByLabelText('API key'), 'synthetic-key')
  await userEvent.click(screen.getByRole('button', { name: 'Use this key' }))
  expect(hostedAI().model).toBe('')
})
