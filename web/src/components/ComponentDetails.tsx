import type { Component } from '@/api/types'
import { specValueText } from '@/lib/specValues'

const cardClassName = 'rounded-lg border border-border bg-card px-4 py-3.5'
const cardTitleClassName = 'text-[13px] leading-none font-semibold text-muted-foreground'

/** A component's specifications and notes, to read. */
export function ComponentDetails({ component }: { component: Component }) {
  const specs = Object.entries(component.specs)

  if (specs.length === 0 && component.notes === '') {
    return (
      <p className="rounded-lg border border-dashed border-border px-4 py-3.5 text-[13.5px] text-muted-foreground">
        No specifications or notes yet. Add them with “Edit details”.
      </p>
    )
  }

  return (
    <div className="animate-appear space-y-6">
      {specs.length > 0 && (
        <section className={cardClassName} aria-labelledby="component-specifications">
          <h2 className={cardTitleClassName} id="component-specifications">Specifications</h2>
          <dl className="mt-1.5 -mb-2 divide-y divide-row">
            {specs.map(([name, value]) => (
              <div key={name} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-2.5 sm:grid-cols-[10rem_minmax(0,1fr)]">
                <dt className="wrap-anywhere text-muted-foreground">{name}</dt>
                <dd className="font-mono text-[13px] wrap-anywhere">{specValueText(value)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {component.notes !== '' && (
        <section className={cardClassName} aria-labelledby="component-notes-title">
          <h2 className={cardTitleClassName} id="component-notes-title">Notes</h2>
          <p className="mt-2.5 max-w-prose wrap-break-word whitespace-pre-wrap">{component.notes}</p>
        </section>
      )}
    </div>
  )
}
