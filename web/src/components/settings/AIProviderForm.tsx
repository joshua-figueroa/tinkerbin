import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, removeAIProviderKey, saveAISettings } from '@/api/client'
import type { AIProvider, AISettings, Settings } from '@/api/types'
import { LoadingStatus } from '@/components/LoadingStatus'
import { RemoveKeyDialog } from '@/components/settings/RemoveKeyDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useUnsavedChangesWarning } from '@/hooks/useUnsavedChangesWarning'
import { aiProviderNames } from '@/lib/aiProviders'
import { errorMessage } from '@/lib/projectLabels'
import { useWorkshopDraft } from '@/lib/workshopDrafts'

// The select can't hold an empty value, so "no provider" gets a name of its own.
const off = 'off'

/** The model the provider uses now: the saved one, or the default. */
function modelInUse(settings: AISettings, provider: AIProvider | ''): string {
  const found = settings.providers.find(({ id }) => id === provider)
  return found ? found.model || found.default_model : ''
}

export function AIProviderForm({ settings }: { settings: AISettings }) {
  const queryClient = useQueryClient()
  const [provider, setProvider] = useState(settings.provider)
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState(modelInUse(settings, settings.provider))
  const selected = settings.providers.find(({ id }) => id === provider)
  const defaultModel = selected?.default_model ?? ''
  const enteredModel = model.trim() || defaultModel
  const hasUnsavedChanges = provider !== settings.provider || apiKey.trim() !== '' || enteredModel !== modelInUse(settings, provider)
  const { leaveDialog } = useUnsavedChangesWarning(hasUnsavedChanges)

  function storeSettings(saved: Settings) {
    queryClient.setQueryData(['settings'], saved)
    void queryClient.invalidateQueries({ queryKey: ['ideas', 'status'] })
  }

  const save = useMutation({
    mutationFn: saveAISettings,
    retry: false,
    onSuccess: (saved) => {
      storeSettings(saved)
      setApiKey('')
      setModel(modelInUse(saved.ai, saved.ai.provider))
    },
  })
  const removeKey = useMutation({ mutationFn: removeAIProviderKey, retry: false, onSuccess: storeSettings })
  const busy = save.isPending || removeKey.isPending
  const fieldErrors = save.error instanceof ApiError ? save.error.fields : {}
  const failure = removeKey.error ?? (Object.keys(fieldErrors).length === 0 ? save.error : null)

  function clearMessages() {
    save.reset()
    removeKey.reset()
  }

  function changeProvider(value: string) {
    const next = settings.providers.find(({ id }) => id === value)?.id ?? ''
    clearMessages()
    setProvider(next)
    // A key typed for one provider must never be saved for another.
    setApiKey('')
    setModel(modelInUse(settings, next))
  }

  useWorkshopDraft(hasUnsavedChanges, {
    save: async () => { await save.mutateAsync({ provider, api_key: apiKey.trim(), model: enteredModel === defaultModel ? '' : enteredModel }) },
    discard: () => {
      setProvider(settings.provider)
      setModel(modelInUse(settings, settings.provider))
      setApiKey('')
      clearMessages()
    },
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    clearMessages()
    // The default is saved as blank, so it follows the default if a later version changes it.
    save.mutate({ provider, api_key: apiKey.trim(), model: enteredModel === defaultModel ? '' : enteredModel })
  }

  return (
    <form className="space-y-3.5" onSubmit={submit}>
      {leaveDialog}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ai-provider">Provider</Label>
        <Select value={provider || off} onValueChange={changeProvider} disabled={busy}>
          <SelectTrigger className="w-full sm:w-56" id="ai-provider">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            <SelectItem value={off}>Off</SelectItem>
            {settings.providers.map(({ id }) => <SelectItem key={id} value={id}>{aiProviderNames[id]}</SelectItem>)}
          </SelectContent>
        </Select>
        {fieldErrors.provider && <p className="text-[13px] text-destructive" role="alert">Provider {fieldErrors.provider}</p>}
      </div>
      {selected && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="ai-key">API key</Label>
            <Input
              id="ai-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              className="font-mono placeholder:text-foreground"
              // A placeholder, so the mask can never be saved as the key.
              placeholder={selected.masked_key}
              value={apiKey}
              disabled={busy}
              aria-invalid={Boolean(fieldErrors.api_key)}
              aria-describedby="ai-key-help"
              onChange={(event) => { clearMessages(); setApiKey(event.currentTarget.value) }}
            />
            {fieldErrors.api_key && <p className="text-[13px] text-destructive" role="alert">API key {fieldErrors.api_key}</p>}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p id="ai-key-help" className="text-[13px] text-muted-foreground">
                {selected.masked_key
                  ? 'A key is saved. Enter a new one to replace it.'
                  : 'Stored unencrypted in your Tinkerbin database, and only shown masked after saving.'}
              </p>
              {selected.masked_key !== '' && (
                <RemoveKeyDialog
                  providerName={aiProviderNames[selected.id]}
                  disabled={busy}
                  onConfirm={() => { clearMessages(); removeKey.mutate(selected.id) }}
                />
              )}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ai-model">Model (optional)</Label>
            <Input
              id="ai-model"
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
              maxLength={100}
              placeholder={selected.default_model}
              value={model}
              disabled={busy}
              aria-invalid={Boolean(fieldErrors.model)}
              aria-describedby="ai-model-help"
              onChange={(event) => { clearMessages(); setModel(event.currentTarget.value) }}
            />
            {fieldErrors.model && <p className="text-[13px] text-destructive" role="alert">Model {fieldErrors.model}</p>}
            <p id="ai-model-help" className="text-[13px] text-muted-foreground">
              Leave blank to use <span className="font-mono">{selected.default_model}</span>.
            </p>
          </div>
        </>
      )}
      {failure && <p className="text-[13px] text-destructive" role="alert">{errorMessage(failure, 'Unable to save the settings')}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || !hasUnsavedChanges}>{save.isPending ? <LoadingStatus label="Saving…" size="inline" instead="Save" /> : 'Save'}</Button>
        {removeKey.isPending && <LoadingStatus label="Removing API key…" className="text-sm" />}
        {save.isSuccess && <p role="status" className="text-sm text-muted-foreground">Settings saved.</p>}
        {removeKey.isSuccess && <p role="status" className="text-sm text-muted-foreground">Key removed.</p>}
      </div>
    </form>
  )
}
