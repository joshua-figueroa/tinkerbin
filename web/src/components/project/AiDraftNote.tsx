/** Shown with wiring or code that was saved from an AI draft. */
export function AiDraftNote({ what }: { what: 'wiring' | 'code' }) {
  return (
    <p className="rounded-md border border-warning bg-warning-surface px-3 py-2 text-[13.5px]">
      <span className="font-semibold">AI-generated {what}.</span> Check voltage, polarity and current limits before powering anything.
    </p>
  )
}
