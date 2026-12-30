import { useEffect, useMemo, useState } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { refreshWorkshop, watchWorkshop } from './api/workshop'
import { noteWorkshopVisit, useWorkshop } from './api/workshopState'
import { LoadingStatus } from './components/LoadingStatus'
import { WorkshopEntryShell, WorkshopLanding } from './components/WorkshopTransfer'
import { Button } from './components/ui/button'
import { rememberComponentListSearch } from './lib/componentListReturn'
import { createQueryClient } from './queryClient'
import { router } from './router'

export function openWorkshopInventory() {
  void router.navigate({ to: '/components', replace: true, ignoreBlocker: true })
}

export function WorkshopApp() {
  const workshop = useWorkshop()
  const queryClient = useMemo(() => createQueryClient(), [workshop?.scope])
  const [error, setError] = useState('')

  async function load() {
    setError('')
    try {
      await refreshWorkshop()
    } catch {
      setError('Could not reach your workshop. Check the connection to Tinkerbin and try again.')
    }
  }

  useEffect(() => {
    const stop = watchWorkshop((previous, next) => {
      rememberComponentListSearch({})
      if (previous && next.active) openWorkshopInventory()
    }, () => {
      setError('Could not reach your workshop. Check the connection to Tinkerbin and try again.')
    })
    void load()
    return stop
  }, [])

  useEffect(() => () => queryClient.clear(), [queryClient])
  useEffect(() => {
    if (workshop?.mode === 'hosted' && workshop?.active) noteWorkshopVisit(workshop.scope)
  }, [workshop?.mode, workshop?.active, workshop?.scope])

  useEffect(() => {
    if (!workshop?.expires_at) return
    const expires = new Date(workshop.expires_at).getTime()
    const timer = window.setTimeout(() => { void load() }, Math.max(100, expires - Date.now() + 50))
    return () => window.clearTimeout(timer)
  }, [workshop?.expires_at])

  if (!workshop && error) return (
    <WorkshopEntryShell>
      <div className="mt-8 max-w-2xl rounded-md border border-border bg-card p-4 sm:p-5">
        <p role="alert">{error}</p>
        <Button className="mt-3" variant="outline" onClick={() => void load()}>Try again</Button>
      </div>
    </WorkshopEntryShell>
  )
  // No header yet: on a home server this is over before it could be seen, and the header would only flash.
  if (!workshop) return (
    <main className="mx-auto max-w-6xl px-4 pt-8">
      <LoadingStatus label="Opening your workshop…" />
    </main>
  )
  if (workshop.mode === 'hosted' && !workshop.active) return <WorkshopLanding onOpen={openWorkshopInventory} />
  return <QueryClientProvider key={workshop.scope} client={queryClient}><RouterProvider router={router} /></QueryClientProvider>
}
