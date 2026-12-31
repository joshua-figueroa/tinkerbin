import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useWorkshop } from '@/api/workshopState'
import { WorkshopCopiesSection } from '@/components/WorkshopTransfer'
import { HostedAIForm } from '@/components/settings/HostedAIForm'
import { getSettings } from '@/api/client'
import { AIProviderForm } from '@/components/settings/AIProviderForm'
import { PageTitle } from '@/components/PageTitle'
import { Button } from '@/components/ui/button'
import { LoadingStatus } from '@/components/LoadingStatus'

const panelClass = 'rounded-md border border-border bg-card p-4 sm:p-5'
const linkClass = 'rounded-sm font-semibold text-primary underline underline-offset-4 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

export function SettingsPage() {
  const workshop = useWorkshop()
  const navigate = useNavigate()
  const hosted = workshop?.mode === 'hosted'
  const openInventory = () => void navigate({ to: '/components', replace: true, ignoreBlocker: true })
  const settings = useQuery({ queryKey: ['settings'], queryFn: getSettings, enabled: !hosted })
  if (hosted) return (
    <div className="max-w-2xl space-y-6 pt-8">
      <PageTitle>Settings</PageTitle>
      <section className={panelClass} aria-labelledby="settings-ai">
        <h2 id="settings-ai" className="font-semibold">AI provider</h2>
        <p className="mt-1 mb-4 text-sm text-muted-foreground">
          Used for project ideas and for drafting a project's wiring and code. Requests go through this Tinkerbin server to the provider you choose, which may charge you for them.
        </p>
        <HostedAIForm providers={workshop.ai_providers ?? []} />
      </section>
      <WorkshopCopiesSection onOpen={openInventory} />
      {workshop.source_url && (
        <section aria-labelledby="settings-about" className={panelClass}>
          <h2 id="settings-about" className="font-semibold">About</h2>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Source</dt>
            <dd><a className={linkClass} href={workshop.source_url} target="_blank" rel="noreferrer">Source code</a></dd>
            <dt className="text-muted-foreground">Self-hosting</dt>
            <dd><a className={linkClass} href={`${workshop.source_url}#run-it`} target="_blank" rel="noreferrer">Run your own Tinkerbin</a></dd>
          </dl>
        </section>
      )}
    </div>
  )

  return (
    <div className="max-w-2xl space-y-6 pt-8">
      <PageTitle>Settings</PageTitle>
      {settings.isPending && <LoadingStatus label="Loading settings…" />}
      {settings.isError && !settings.data && (
        <div className={panelClass}>
          <p role="alert">Could not load settings.</p>
          <Button variant="outline" className="mt-3" onClick={() => void settings.refetch()}>Try again</Button>
        </div>
      )}
      {/* A backup must stay within reach when the rest of the page cannot load. */}
      {settings.isError && !settings.data && <WorkshopCopiesSection onOpen={openInventory} />}
      {settings.data && (
        <>
          <section aria-labelledby="settings-ai" className={panelClass}>
            <h2 id="settings-ai" className="font-semibold">AI provider</h2>
            <p className="mt-1 mb-4 text-sm text-muted-foreground">
              Used for project ideas and for drafting a project's wiring and code. Requests go from your Tinkerbin server straight to the provider you choose.
            </p>
            <AIProviderForm settings={settings.data.ai} />
          </section>
          <WorkshopCopiesSection onOpen={openInventory} />
          <section aria-labelledby="settings-about" className={panelClass}>
            <h2 id="settings-about" className="font-semibold">About</h2>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">Version</dt>
              <dd className="font-mono">{settings.data.about.version}</dd>
              <dt className="text-muted-foreground">Copyright</dt>
              <dd>{settings.data.about.copyright}</dd>
              <dt className="text-muted-foreground">Licence</dt>
              <dd>{settings.data.about.licence}</dd>
              <dt className="text-muted-foreground">Source</dt>
              <dd>
                <a
                  className={linkClass}
                  href={settings.data.about.source_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  Source code
                </a>
              </dd>
            </dl>
          </section>
        </>
      )}
    </div>
  )
}
