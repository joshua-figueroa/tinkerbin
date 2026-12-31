import type { AIProvider, AIProviderModels } from '@/api/types'

export const aiProviderNames: Record<AIProvider, string> = {
  anthropic: 'Anthropic Claude',
  openai: 'OpenAI',
  gemini: 'Google Gemini',
}

/** A blank model, or one that is no longer offered, means the default. */
export function modelInUse(provider: AIProviderModels | undefined, saved: string): string {
  if (!provider) return ''
  return provider.models.includes(saved) ? saved : provider.models[0] ?? ''
}

/** The default is saved as blank, so it follows the default if a later version changes it. */
export function modelToSave(provider: AIProviderModels | undefined, chosen: string): string {
  return chosen === provider?.models[0] ? '' : chosen
}
