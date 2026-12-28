import { Link } from '@tanstack/react-router'

export function BackToComponentsLink() {
  return (
    <Link
      className="mt-4 inline-block rounded-sm text-[13.5px] font-semibold text-primary underline underline-offset-4 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:ring-[3px] focus-visible:ring-primary/20"
      to="/components"
    >
      Back to components
    </Link>
  )
}
