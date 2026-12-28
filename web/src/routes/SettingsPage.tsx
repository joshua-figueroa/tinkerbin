import { useQuery } from '@tanstack/react-query'
import { getSettings } from '@/api/client'
import { AIProviderForm } from '@/components/settings/AIProviderForm'
import { PageTitle } from '@/components/PageTitle'
import { Button } from '@/components/ui/button'
import { LoadingStatus } from '@/components/LoadingStatus'

const panelClass = 'rounded-md border border-border bg-card p-4 sm:p-5'

export function SettingsPage() {
  const settings = useQuery({ queryKey: ['settings'], queryFn: getSettings })

  return (
    <div className="max-w-2xl space-y-5 pt-6">
      <PageTitle>Settings</PageTitle>
      {settings.isPending && <LoadingStatus label="Loading settings…" />}
      {settings.isError && !settings.data && (
        <div className={panelClass}>
          <p role="alert">Could not load settings.</p>
          <Button variant="outline" className="mt-3" onClick={() => void settings.refetch()}>Try again</Button>
        </div>
      )}
      {settings.data && (
        <>
          <section aria-labelledby="settings-ai" className={panelClass}>
            <h2 id="settings-ai" className="text-lg font-semibold">AI provider</h2>
            <p className="mt-1 mb-4 text-sm text-muted-foreground">
              Used for project ideas. Requests go from your Tinkerbin server straight to the provider you choose.
            </p>
            {settings.data.fake_ai && (
              <p className="mb-4 rounded-md border border-border bg-muted p-3 text-sm">
                This server was started with sample AI responses (<code className="font-mono">TINKERBIN_FAKE_AI</code>), so the provider below isn't used.
              </p>
            )}
            <AIProviderForm settings={settings.data.ai} />
          </section>
          <section aria-labelledby="settings-about" className={panelClass}>
            <h2 id="settings-about" className="text-lg font-semibold">About</h2>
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
                  className="rounded-sm font-semibold text-primary underline underline-offset-4 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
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
