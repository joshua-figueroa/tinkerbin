import { useState } from 'react'
import type { FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { setHostedAI, useHostedAI } from '@/api/workshopState'
import type { AIProvider, AIProviderModels } from '@/api/types'
import { AIModelSelect } from '@/components/settings/AIModelSelect'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { aiProviderNames, modelInUse, modelToSave } from '@/lib/aiProviders'

type Field = 'provider' | 'key'

/** The end of the key, enough to tell which one it is without showing it. */
function masked(key: string) {
  return key.length > 8 ? `••••••••${key.slice(-4)}` : '••••••••'
}

/** A hosted workshop's AI settings. The key is kept in this tab's memory and never sent to be stored. */
export function HostedAIForm({ providers }: { providers: AIProviderModels[] }) {
  const configured = useHostedAI()
  const queryClient = useQueryClient()
  const [provider, setProvider] = useState(configured.provider)
  const [model, setModel] = useState(savedModel(configured.provider))
  const [key, setKey] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({})
  const [message, setMessage] = useState('')
  const selected = providers.find(({ id }) => id === provider)
  const keyInUse = provider !== '' && provider === configured.provider ? configured.key : ''
  const hasChanges = provider !== configured.provider || key.trim() !== '' || model !== savedModel(provider)

  function savedModel(id: AIProvider | '') {
    return modelInUse(providers.find((item) => item.id === id), id === configured.provider ? configured.model : '')
  }

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ['ideas', 'status'] })
    void queryClient.invalidateQueries({ queryKey: ['project-draft-preview'] })
  }

  function edited(field: Field) {
    setMessage('')
    setFieldErrors((current) => ({ ...current, [field]: undefined }))
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const activeKey = key.trim() || keyInUse
    const problems: Partial<Record<Field, string>> = {}
    if (!provider) problems.provider = 'Choose a provider.'
    if (!activeKey) problems.key = 'Enter your API key.'
    else if (!/^[!-~]{1,500}$/.test(activeKey)) problems.key = 'This doesn’t look like an API key. Check for spaces or missing characters.'
    setFieldErrors(problems)
    setMessage('')
    if (!provider || Object.keys(problems).length > 0) return
    setHostedAI({ provider, model: modelToSave(selected, model), key: activeKey })
    setKey('')
    setMessage('Key ready to use in this tab.')
    refresh()
  }

  function forget() {
    setHostedAI({ provider: configured.provider, model: configured.model, key: '' })
    setKey('')
    setFieldErrors({})
    setMessage('Key forgotten.')
    refresh()
  }

  return (
    <form className="space-y-3.5" noValidate onSubmit={save}>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="hosted-ai-provider">Provider</Label>
        <Select value={provider} onValueChange={(value) => {
          const choice = providers.find(({ id }) => id === value)?.id
          if (!choice) return
          edited('provider')
          setProvider(choice)
          // A key typed for one provider must never be used for another.
          setKey('')
          setModel(savedModel(choice))
        }}>
          <SelectTrigger id="hosted-ai-provider" className="w-full sm:w-56" aria-invalid={Boolean(fieldErrors.provider)}>
            <SelectValue placeholder="Choose a provider" />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            {providers.map(({ id }) => <SelectItem key={id} value={id}>{aiProviderNames[id]}</SelectItem>)}
          </SelectContent>
        </Select>
        {fieldErrors.provider && <p className="text-[13px] text-destructive" role="alert">{fieldErrors.provider}</p>}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="hosted-ai-key">API key</Label>
        <Input
          id="hosted-ai-key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          className="font-mono placeholder:text-foreground"
          maxLength={500}
          // A placeholder, so the mask can never be used as the key.
          placeholder={keyInUse ? masked(keyInUse) : undefined}
          value={key}
          aria-invalid={Boolean(fieldErrors.key)}
          aria-describedby="hosted-ai-key-help"
          onChange={(event) => { edited('key'); setKey(event.currentTarget.value) }}
        />
        {fieldErrors.key && <p className="text-[13px] text-destructive" role="alert">{fieldErrors.key}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p id="hosted-ai-key-help" className="text-[13px] text-muted-foreground">
            {keyInUse
              ? 'A key is in use in this tab. Enter a new one to replace it.'
              : 'Kept in this tab’s memory only. Reloading or closing the tab forgets it.'}
          </p>
          {keyInUse && <Button type="button" variant="outline" size="sm" onClick={forget}>Forget key</Button>}
        </div>
      </div>
      {selected && (
        <AIModelSelect
          id="hosted-ai-model"
          models={selected.models}
          value={model}
          onChange={(value) => { setMessage(''); setModel(value) }}
        />
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!hasChanges}>{keyInUse ? 'Save' : 'Use this key'}</Button>
        {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
      </div>
    </form>
  )
}
