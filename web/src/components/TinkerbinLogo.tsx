/** The Tinkerbin mark and name, drawn in the theme's own colours so it needs no dark version. */
export function TinkerbinLogo() {
  return (
    <span className="flex items-center gap-2">
      <svg aria-hidden="true" viewBox="2 8 28 16" className="block h-[18px] w-auto flex-none fill-primary">
        <path d="M4 8H10C10.5 10.5 12 12 14 12H18C20 12 21.5 10.5 22 8H28A2 2 0 0 1 30 10V18A2 2 0 0 1 28 20V24H26V20H24V24H22V20H20V24H18V20H14V24H12V20H10V24H8V20H6V24H4V20A2 2 0 0 1 2 18V10A2 2 0 0 1 4 8Z" />
      </svg>
      <span aria-hidden="true" className="text-[20px] leading-none font-[750] tracking-[-0.03em] font-stretch-[112%]">tinkerbin</span>
    </span>
  )
}
