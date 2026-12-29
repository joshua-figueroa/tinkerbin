import { ToggleGroup as ToggleGroupPrimitive } from 'radix-ui'
import { Fragment, useState } from 'react'
import { projectStatusValues } from '@/api/types'
import type { ProjectStatus } from '@/api/types'
import { statusLabels } from '@/lib/projectLabels'
import { cn } from '@/lib/utils'

interface ProjectStatusTrackProps {
  status: ProjectStatus
  disabled: boolean
  onChange: (status: ProjectStatus) => void
}

const stepDuration = 180
const lastStep = projectStatusValues.length - 1

/** How long a pad waits for the track to reach it, so a move of two steps runs along the track in order. */
function delayFor(step: number, from: number, to: number): number {
  if (step > from && step <= to) return (step - from - 1) * stepDuration
  if (step <= from && step > to) return (from - step) * stepDuration
  return 0
}

/** The project's status as solder pads on a circuit track, which fills as far as the project has got. */
export function ProjectStatusTrack({ status, disabled, onChange }: ProjectStatusTrackProps) {
  const current = projectStatusValues.indexOf(status)
  const [move, setMove] = useState({ from: current, to: current })
  if (move.to !== current) setMove({ from: move.to, to: current })

  return (
    <ToggleGroupPrimitive.Root
      type="single"
      aria-label="Status"
      className="flex h-9 w-fit items-center rounded-md border border-border bg-card px-1"
      value={status}
      disabled={disabled}
      onValueChange={(value) => {
        const chosen = projectStatusValues.find((candidate) => candidate === value)
        if (chosen && chosen !== status) onChange(chosen)
      }}
    >
      {projectStatusValues.map((value, step) => {
        const reached = step <= current
        const isCurrent = step === current
        const soldered = step < current || (isCurrent && step === lastStep)
        const delay = delayFor(step, move.from, move.to)
        return (
          <Fragment key={value}>
            {step > 0 && (
              <span aria-hidden="true" className="h-0.5 w-4 flex-none bg-muted-foreground/35 sm:w-8">
                <span
                  className={cn('block h-full origin-left bg-primary transition-transform duration-[180ms] ease-out', !reached && 'scale-x-0')}
                  style={{ transitionDelay: `${delay}ms` }}
                />
              </span>
            )}
            <ToggleGroupPrimitive.Item
              value={value}
              className={cn(
                'group flex h-7 cursor-pointer items-center gap-1.5 rounded-sm px-1.5 text-[13px] outline-none transition-colors duration-200 hover:bg-muted hover:text-foreground sm:px-2',
                'focus-visible:ring-[3px] focus-visible:ring-primary/20 focus-visible:outline-1 focus-visible:outline-primary disabled:cursor-default disabled:opacity-60',
                !reached && 'text-muted-foreground',
              )}
            >
              <SolderPad reached={reached} soldered={soldered} arriving={isCurrent && move.from !== move.to} delay={delay} />
              <span className="grid text-left">
                <span className={cn('col-start-1 row-start-1 transition-[font-weight] duration-200', isCurrent && 'font-semibold')}>{statusLabels[value]}</span>
                {/* Holds the width of the bold label, so nothing shifts when the status moves. */}
                <span aria-hidden="true" className="invisible col-start-1 row-start-1 font-semibold">{statusLabels[value]}</span>
              </span>
            </ToggleGroupPrimitive.Item>
          </Fragment>
        )
      })}
    </ToggleGroupPrimitive.Root>
  )
}

interface SolderPadProps {
  reached: boolean
  /** Filled in and ticked: this stage is done. */
  soldered: boolean
  arriving: boolean
  delay: number
}

function SolderPad({ reached, soldered, arriving, delay }: SolderPadProps) {
  const transitionDelay = `${reached ? delay + stepDuration / 2 : delay}ms`
  return (
    <span aria-hidden="true" className="relative block size-4 flex-none">
      {arriving && <span className="absolute inset-0 animate-solder-ring rounded-full border-2 border-primary opacity-0" style={{ animationDelay: transitionDelay }} />}
      <svg viewBox="0 0 16 16" className="block size-4" fill="none">
        <circle
          cx="8" cy="8" r="7" strokeWidth="2"
          className={cn('transition-colors duration-200', reached ? 'stroke-primary' : 'stroke-muted-foreground/50')}
          style={{ transitionDelay }}
        />
        <circle
          cx="8" cy="8" r="7"
          className={cn('origin-center fill-primary transition-transform duration-200 ease-out', soldered ? 'scale-100' : reached ? 'scale-[0.45]' : 'scale-0')}
          style={{ transitionDelay }}
        />
        <path
          d="M4.8 8.3 7 10.5 11.2 5.9" pathLength="1" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
          className={cn('stroke-primary-foreground transition-[stroke-dashoffset,opacity] duration-200 ease-out [stroke-dasharray:1]', soldered ? 'opacity-100 [stroke-dashoffset:0]' : 'opacity-0 [stroke-dashoffset:1]')}
          style={{ transitionDelay }}
        />
      </svg>
    </span>
  )
}
