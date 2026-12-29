import { describe, expect, it } from 'vitest'
import { boundsOf, placeholderLayout, placeholderSizeRange, rotateAround, wireColour, wirePoints } from './geometry'
import type { Point, WireDirection } from './geometry'

describe('wirePoints', () => {
  const from = { x: 0, y: 0 }
  const to = { x: 100, y: 50 }

  it('draws a straight line when there are no instructions', () => {
    expect(wirePoints(from, to, [])).toEqual([from, to])
  })

  it('applies steps in order from the source, then joins the target with a corner', () => {
    expect(wirePoints(from, to, ['v10', 'h20'])).toEqual([
      { x: 0, y: 0 }, { x: 0, y: 10 }, { x: 20, y: 10 }, { x: 100, y: 10 }, { x: 100, y: 50 },
    ])
  })

  it('applies steps after * from the target, in reverse order', () => {
    // From the target: h-30 first (it is last in the list), then v-5.
    expect(wirePoints(from, to, ['v10', '*', 'v-5', 'h-30'])).toEqual([
      { x: 0, y: 0 }, { x: 0, y: 10 }, { x: 70, y: 10 }, { x: 70, y: 45 }, { x: 70, y: 50 }, { x: 100, y: 50 },
    ])
  })

  it('leaves out the corner when the two ends already line up', () => {
    expect(wirePoints(from, { x: 100, y: 10 }, ['v10'])).toEqual([{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 100, y: 10 }])
    expect(wirePoints(from, { x: 0, y: 40 }, ['v10'])).toEqual([{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 0, y: 40 }])
  })

  it('ignores steps it does not understand and any second *', () => {
    expect(wirePoints(from, to, ['x9', 'v', 'h1e3', 'v10', '*', '*', 'diagonal'])).toEqual([
      { x: 0, y: 0 }, { x: 0, y: 10 }, { x: 100, y: 10 }, { x: 100, y: 50 },
    ])
  })

  it('accepts decimals', () => {
    expect(wirePoints(from, { x: 0, y: 9 }, ['v-2.5'])).toEqual([{ x: 0, y: 0 }, { x: 0, y: -2.5 }, { x: 0, y: 9 }])
  })
})

describe('rotateAround', () => {
  it.each([
    [0, { x: 10, y: 0 }],
    [90, { x: 0, y: 10 }],
    [180, { x: -10, y: 0 }],
    [270, { x: 0, y: -10 }],
    [-90, { x: 0, y: -10 }],
  ])('turns a point %i degrees clockwise on screen', (degrees, expected) => {
    const turned = rotateAround({ x: 10, y: 0 }, { x: 0, y: 0 }, degrees)
    expect(turned.x).toBeCloseTo(expected.x)
    expect(turned.y).toBeCloseTo(expected.y)
  })

  it('turns around the given centre', () => {
    const turned = rotateAround({ x: 30, y: 20 }, { x: 20, y: 20 }, 90)
    expect(turned.x).toBeCloseTo(20)
    expect(turned.y).toBeCloseTo(30)
  })
})

/** Wires that go straight from the box to where they end. */
function straight(ends: Record<string, Point>): Map<string, WireDirection> {
  return new Map(Object.entries(ends).map(([name, end]) => [name, { leaves: end, towards: end }]))
}

describe('placeholderLayout', () => {
  it('lists each pin once down the left edge and grows with the pin count', () => {
    const none = placeholderLayout([])
    const three = placeholderLayout(['VCC', 'GND', 'VCC', 'OUT'])
    expect(three.pins.map((pin) => pin.name)).toEqual(['VCC', 'GND', 'OUT'])
    expect(three.pins.every((pin) => pin.x === 0)).toBe(true)
    expect(three.pins[1].y).toBeGreaterThan(three.pins[0].y)
    expect(three.height).toBeGreaterThan(none.height)
    expect(three.pins[2].y).toBeLessThan(three.height)
  })

  it.each([
    ['left', { x: -300, y: 20 }],
    ['right', { x: 300, y: -20 }],
    ['top', { x: 60, y: -300 }],
    ['bottom', { x: -60, y: 300 }],
  ])('puts a pin on the %s when its wire leaves that way', (side, direction) => {
    const { width, height, pins: [pin] } = placeholderLayout(['+'], straight({ '+': direction }))
    expect(pin.side).toBe(side)
    if (side === 'left') expect(pin.x).toBe(0)
    if (side === 'right') expect(pin.x).toBe(width)
    if (side === 'top') expect(pin.y).toBe(0)
    if (side === 'bottom') expect(pin.y).toBe(height)
  })

  it('orders the pins on a side by where their wires go, so the wires do not cross', () => {
    const { pins } = placeholderLayout(['+', '-'], straight({ '+': { x: 80, y: -300 }, '-': { x: -80, y: -300 } }))
    const [plus, minus] = pins
    expect([plus.name, minus.name]).toEqual(['+', '-'])
    expect(minus.x).toBeLessThan(plus.x)
  })

  it('keeps pins with no wire on the left, below the ones with a wire', () => {
    const { pins: [spare, wired, away] } = placeholderLayout(['NC', 'OUT', 'VCC'], straight({ OUT: { x: -300, y: 0 }, VCC: { x: 300, y: 0 } }))
    expect(spare.side).toBe('left')
    expect(spare.y).toBeGreaterThan(wired.y)
    expect(away.y).toBe(wired.y)
  })

  it('widens the box for a long row of pins instead of letting their names overlap', () => {
    const names = Array.from({ length: 10 }, (_, index) => `GPIO${index}`)
    const { width, pins } = placeholderLayout(names, straight(Object.fromEntries(names.map((name, index) => [name, { x: index, y: -300 }]))))
    expect(width).toBeGreaterThan(150)
    expect(pins[0].x).toBeGreaterThan(0)
    expect(pins[9].x).toBeLessThan(width)
    expect(pins[1].x - pins[0].x).toBeGreaterThan(30)
  })

  it('never grows taller than it would be with every pin on the left', () => {
    const everySide = straight({ A: { x: 0, y: -300 }, B: { x: 0, y: 300 }, C: { x: 300, y: 0 } })
    expect(placeholderLayout(['A', 'B', 'C'], everySide).height).toBeLessThanOrEqual(placeholderLayout(['A', 'B', 'C']).height)
  })

  it('orders pins by where their wires end, even when they leave the same way', () => {
    const { pins: [plus, minus] } = placeholderLayout(['+', '-'], new Map([
      ['+', { leaves: { x: 0, y: -20 }, towards: { x: 80, y: -300 } }],
      ['-', { leaves: { x: 0, y: -20 }, towards: { x: -80, y: -300 } }],
    ]))
    expect([plus.side, minus.side]).toEqual(['top', 'top'])
    expect(minus.x).toBeLessThan(plus.x)
  })

  it('orders pins whose wires end together by their wires, so two boxes agree', () => {
    const end = { x: 300, y: 0 }
    const { pins: [first, second] } = placeholderLayout(['A', 'B'], straight({ B: end, A: end }))
    expect(second.y).toBeLessThan(first.y)
  })
})

describe('placeholderSizeRange', () => {
  it('covers a box with all its pins on any one side', () => {
    const names = Array.from({ length: 10 }, (_, index) => `GPIO${index}`)
    const { smallest, largest } = placeholderSizeRange(names)
    for (const end of [{ x: -300, y: 0 }, { x: 300, y: 0 }, { x: 0, y: -300 }, { x: 0, y: 300 }]) {
      const { width, height } = placeholderLayout(names, straight(Object.fromEntries(names.map((name) => [name, end]))))
      expect(width).toBeLessThanOrEqual(largest.width)
      expect(height).toBeLessThanOrEqual(largest.height)
      expect(width).toBeGreaterThanOrEqual(smallest.width)
      expect(height).toBeGreaterThanOrEqual(smallest.height)
    }
  })
})

describe('boundsOf', () => {
  it('covers every point and box with a margin', () => {
    expect(boundsOf([{ x: -5, y: 10 }, { x: 40, y: 2 }], [{ left: 0, top: 0, width: 20, height: 100 }], 10)).toEqual({
      left: -15, top: -10, width: 65, height: 120,
    })
  })

  it('gives an empty diagram a small area rather than none', () => {
    expect(boundsOf([], [], 10)).toEqual({ left: -10, top: -10, width: 20, height: 20 })
  })
})

describe('wireColour', () => {
  it.each([
    ['red', 'red'],
    ['#00ff00', '#00ff00'],
    ['', 'green'],
    ['url(http://example.com/x)', 'green'],
    ['red; background: blue', 'green'],
  ])('%j draws as %s', (colour, expected) => {
    expect(wireColour(colour)).toBe(expected)
  })
})
