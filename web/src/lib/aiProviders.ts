import type { AIProvider } from '@/api/types'

export const aiProviderNames: Record<AIProvider, string> = {
  anthropic: 'Anthropic Claude',
  openai: 'OpenAI',
  gemini: 'Google Gemini',
}
