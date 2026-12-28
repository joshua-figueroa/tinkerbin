import { cn } from '@/lib/utils'
import { categoryBandColor } from '@/lib/categoryBands'

const bodyPath =
  'M34 4H42C48 4 48 8 54 8H86C92 8 92 4 98 4H106A6 6 0 0 1 112 10V30A6 6 0 0 1 106 36H98C92 36 92 32 86 32H54C48 32 48 36 42 36H34A6 6 0 0 1 28 30V10A6 6 0 0 1 34 4Z'

// The outer bands sit on the wider ends of the body, so they are taller than the middle three.
const bands = [
  { category: 'sensor', x: 35, y: 4, height: 32 },
  { category: 'actuator', x: 56, y: 8, height: 24 },
  { category: 'communication', x: 67, y: 8, height: 24 },
  { category: 'power', x: 78, y: 8, height: 24 },
  { category: 'passive', x: 99, y: 4, height: 32 },
]

const secondsBetweenBands = 0.2

/**
 * A resistor whose colour bands are painted on one after another, for waits of more than a moment.
 * Decorative: put it next to text that says what is happening. With "reduce motion" on, it is a
 * still resistor with every band showing.
 */
export function ResistorLoader({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 140 40" className={cn('h-10 w-35 flex-none', className)}>
      <path d="M0 20H28M112 20H140" className="stroke-muted-foreground" strokeWidth="2" />
      <path d={bodyPath} className="fill-muted" />
      {bands.map(({ category, x, y, height }, index) => (
        <rect
          key={category}
          x={x}
          y={y}
          width="6"
          height={height}
          fill={categoryBandColor(category)}
          className="origin-center animate-resistor-band [transform-box:fill-box]"
          style={{ animationDelay: `${index * secondsBetweenBands}s` }}
        />
      ))}
      <path d={bodyPath} className="fill-none stroke-muted-foreground" strokeWidth="1.5" />
    </svg>
  )
}
