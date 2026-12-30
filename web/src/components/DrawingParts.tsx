import { useRef } from 'react'
import type { ChangeEvent, ReactNode } from 'react'
import { ArrowLeftIcon, UploadIcon } from 'lucide-react'
import type { FritzingPartDrawing } from '@/api/types'
import { Button } from '@/components/ui/button'

/** More names than this, such as a breadboard's holes, are a count rather than a list. */
const maxListedPins = 60

export function BackButton({ children, ...props }: { children: ReactNode; disabled: boolean; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="sm" className="-ml-3" {...props}>
      <ArrowLeftIcon />
      {children}
    </Button>
  )
}

interface FilePickerButtonProps {
  label: string
  accept: string
  disabled: boolean
  onChange: (event: ChangeEvent<HTMLInputElement>) => void
}

/** The browser's own file control can't be styled to match the buttons beside it. */
export function FilePickerButton({ label, accept, disabled, onChange }: FilePickerButtonProps) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button type="button" variant="outline" disabled={disabled} onClick={() => input.current?.click()}>
        <UploadIcon />
        {label}
      </Button>
      <input ref={input} hidden type="file" aria-label={label} accept={accept} disabled={disabled} onChange={onChange} />
    </>
  )
}

/** A drawing with a dot on each pin, on a sheet of paper that stays pale in the dark theme. */
export function DrawingPicture({ drawing, src }: { drawing: FritzingPartDrawing; src: string }) {
  return (
    <div className="drawing-paper flex justify-center bg-card p-5 [--tallest:180px] md:[--tallest:300px]">
      <div
        className="relative max-w-full"
        style={{ width: `calc(var(--tallest) * ${drawing.width / drawing.height})`, aspectRatio: `${drawing.width} / ${drawing.height}` }}
      >
        <img className="absolute inset-0 size-full" src={src} alt={`Drawing of ${drawing.title}`} />
        {drawing.pins.map((pin) => (
          <span
            key={pin.name}
            className="absolute size-1.5 -translate-1/2 rounded-full border border-primary bg-card/70"
            style={{ left: `${(pin.x / drawing.width) * 100}%`, top: `${(pin.y / drawing.height) * 100}%` }}
            title={pin.name}
          />
        ))}
      </div>
    </div>
  )
}

export function PinNames({ pins }: { pins: FritzingPartDrawing['pins'] }) {
  return (
    <p className="text-[13px] wrap-anywhere">
      <span className="font-semibold">{pins.length} {pins.length === 1 ? 'pin' : 'pins'}</span>
      {pins.length <= maxListedPins && <span className="font-mono text-[12.5px]"> {pins.map((pin) => pin.name).join(', ')}</span>}
    </p>
  )
}
