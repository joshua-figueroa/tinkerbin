import { describe, expect, it } from 'vitest'
import { wirePoints } from './geometry'
import type { Box, Point } from './geometry'
import { routeWires, stepsFrom } from './route'
import type { RouteEnd, WireToRoute } from './route'

const box = (left: number, top: number, width = 100, height = 60): Box => ({ left, top, width, height })
const end = (partId: string, pin: string, x: number, y: number): RouteEnd => ({ partId, pin, position: { x, y } })

function route(wires: [RouteEnd, RouteEnd][], boxes: Record<string, Box>, visitLimit?: number): Point[][] {
  const toRoute = wires.map(([from, to], index): WireToRoute => ({ index, from, to }))
  const steps = routeWires(toRoute, new Map(Object.entries(boxes)), visitLimit)
  return toRoute.map(({ index, from, to }) => wirePoints(from.position, to.position, steps.get(index) ?? ['no route']))
}

function legs(points: Point[]): [Point, Point][] {
  return points.slice(1).map((point, index): [Point, Point] => [points[index], point]).filter(([a, b]) => Math.hypot(a.x - b.x, a.y - b.y) > 0.05)
}

function isRightAngled(points: Point[]): boolean {
  return legs(points).every(([a, b]) => Math.abs(a.x - b.x) < 0.02 || Math.abs(a.y - b.y) < 0.02)
}

function bends(points: Point[]): number {
  return legs(points).length - 1
}

function crossesBox(points: Point[], { left, top, width, height }: Box): boolean {
  return legs(points).some(([a, b]) => Math.max(a.x, b.x) > left && Math.min(a.x, b.x) < left + width && Math.max(a.y, b.y) > top && Math.min(a.y, b.y) < top + height)
}

function lengthTogether(first: Point[], second: Point[]): number {
  let length = 0
  for (const [a, b] of legs(first)) {
    for (const [c, d] of legs(second)) {
      for (const [along, across] of [['x', 'y'], ['y', 'x']] as const) {
        const parallel = Math.abs(a[across] - b[across]) < 0.02 && Math.abs(c[across] - d[across]) < 0.02
        if (!parallel || Math.abs(a[across] - c[across]) >= 6) continue
        length += Math.max(0, Math.min(Math.max(a[along], b[along]), Math.max(c[along], d[along])) - Math.max(Math.min(a[along], b[along]), Math.min(c[along], d[along])))
      }
    }
  }
  return length
}

describe('routeWires', () => {
  it('draws a straight wire between pins that line up', () => {
    const steps = routeWires([{ index: 4, from: end('a', '1', 100, 30), to: end('b', '1', 300, 30) }], new Map([['a', box(0, 0)], ['b', box(300, 0)]]))
    expect(steps).toEqual(new Map([[4, []]]))
  })

  it('draws an L when one corner is enough', () => {
    const boxes = { a: box(0, 0), b: box(250, 200) }
    const [points] = route([[end('a', '1', 100, 30), end('b', '1', 300, 200)]], boxes)
    expect(isRightAngled(points)).toBe(true)
    expect(bends(points)).toBe(1)
  })

  it('draws a Z between facing edges that are offset', () => {
    const [points] = route([[end('a', '1', 100, 30), end('b', '1', 300, 90)]], { a: box(0, 0), b: box(300, 60) })
    expect(isRightAngled(points)).toBe(true)
    expect(bends(points)).toBe(2)
  })

  it('goes around a part in the way', () => {
    const boxes = { a: box(0, 0), wall: box(180, -60, 60, 200), b: box(320, 0) }
    const [points] = route([[end('a', '1', 100, 30), end('b', '1', 320, 30)]], boxes)
    expect(isRightAngled(points)).toBe(true)
    expect(crossesBox(points, boxes.wall)).toBe(false)
  })

  it('goes around its own part', () => {
    const boxes = { a: box(0, 200), b: box(0, 0) }
    const [points] = route([[end('a', '1', 50, 255), end('b', '1', 50, 60)]], boxes)
    expect(isRightAngled(points)).toBe(true)
    expect(legs(points)[0][1].y).toBeGreaterThanOrEqual(270)
    expect(crossesBox(points.slice(1), boxes.a)).toBe(false)
  })

  it('keeps wires from neighbouring pins apart', () => {
    const wires = Array.from({ length: 6 }, (_, index): [RouteEnd, RouteEnd] => [
      end('board', `${index}`, 100 + index * 9.6, 205), end('box', `${index}`, 340 + index * 24, 320),
    ])
    const paths = route(wires, { board: box(0, 0, 280, 210), box: box(320, 320, 170, 70) })
    paths.forEach((path, index) => {
      expect(isRightAngled(path)).toBe(true)
      for (const other of paths.slice(index + 1)) expect(lengthTogether(path, other)).toBeLessThanOrEqual(20)
    })
  })

  it('routes wires that share a pin', () => {
    const boxes = { board: box(0, 0, 280, 210), a: box(0, 300), b: box(150, 300), c: box(300, 300) }
    const paths = route(['a', 'b', 'c'].map((id): [RouteEnd, RouteEnd] => [end('board', 'GND', 130.4, 205), end(id, '1', boxes[id as 'a'].left + 50, 300)]), boxes)
    for (const path of paths) {
      expect(isRightAngled(path)).toBe(true)
      for (const each of Object.values(boxes)) expect(crossesBox(path.slice(1, -1), each)).toBe(false)
    }
  })

  it.each([
    ['around the board', end('board', '5V', 160, 200), end('relay', 'VCC', 220, -80), { x: 60, y: 30 }],
    ['between facing edges', end('board', '7', 160, 5), end('relay', 'VCC', 220, -80), { x: 60, y: 30 }],
    ['from a side', end('board', 'USB', 280, 100), end('relay', 'VCC', 220, -80), { x: 60, y: -40 }],
  ])('leaves no loose tails when a part is dragged afterwards (%s)', (_where, from, to, drag) => {
    const steps = routeWires([{ index: 0, from, to }], new Map([['board', box(0, 0, 280, 205)], ['relay', box(150, -160, 150, 80)]])).get(0) ?? []
    const points = wirePoints(from.position, { x: to.position.x + drag.x, y: to.position.y + drag.y }, steps)
    expect(isRightAngled(points)).toBe(true)
    const headings = legs(points).map(([a, b]) => `${Math.sign(Math.round(b.x - a.x))},${Math.sign(Math.round(b.y - a.y))}`)
    const turnsBack = headings.slice(1).some((heading, index) => {
      const [x, y] = heading.split(',').map(Number)
      const [previousX, previousY] = headings[index].split(',').map(Number)
      return x * previousX + y * previousY < 0
    })
    expect(turnsBack).toBe(false)
  })

  it('starts and ends exactly on the pins', () => {
    const from = end('a', '1', 100, 9.6)
    const to = end('b', '1', 315.5, 200)
    const [points] = route([[from, to]], { a: box(0, 0), b: box(250, 200) })
    expect(points[0]).toEqual(from.position)
    expect(points.at(-1)).toEqual(to.position)
    expect(isRightAngled(points)).toBe(true)
  })

  it('still gives a right-angled wire when there is no way through', () => {
    const walls = { n: box(-60, -90, 260, 30), s: box(-60, 120, 260, 30), w: box(-60, -90, 30, 240), e: box(170, -90, 30, 240) }
    const [points] = route([[end('a', '1', 100, 30), end('b', '1', 400, 30)], [end('a', '2', 100, 40), end('b', '2', 400, 90)]], { a: box(0, 0), b: box(400, 0, 100, 120), ...walls })
    expect(isRightAngled(points)).toBe(true)
  })

  it('still gives a right-angled wire when the work limit is reached', () => {
    const [points] = route([[end('a', '1', 100, 30), end('b', '1', 300, 90)]], { a: box(0, 0), b: box(300, 60) }, 1)
    expect(isRightAngled(points)).toBe(true)
    expect(points.at(-1)).toEqual({ x: 300, y: 90 })
  })

  it('routes a diagram of 30 parts and 120 wires around the parts', () => {
    const boxes = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`p${index}`, box((index % 6) * 230, Math.floor(index / 6) * 180, 150, 100)]))
    const pinOn = (part: number, pin: number) => {
      const { left, top } = boxes[`p${part}`]
      return end(`p${part}`, `${pin}`, left + 10 + ((pin * 9.6) % 130), top + (pin % 2) * 100)
    }
    const wires = Array.from({ length: 120 }, (_, index): [RouteEnd, RouteEnd] => [pinOn(index % 30, index), pinOn((index * 7 + 3) % 30, index + 5)])
      .filter(([from, to]) => from.partId !== to.partId)
    const paths = route(wires, boxes)
    const through = paths.filter((path, index) => Object.entries(boxes).some(([id, each]) => {
      const own = id === wires[index][0].partId || id === wires[index][1].partId
      return crossesBox(own ? path.slice(1, -1) : path, each)
    }))
    expect(through).toHaveLength(0)
  })

  it('gives the same routes every time', () => {
    const wires = Array.from({ length: 5 }, (_, index): [RouteEnd, RouteEnd] => [end('a', `${index}`, 100, 10 + index * 10), end('b', `${index}`, 310 - index * 10, 200)])
    const boxes = { a: box(0, 0), b: box(250, 200) }
    expect(route(wires, boxes)).toEqual(route(wires, boxes))
  })
})

describe('stepsFrom', () => {
  it('writes only steps the server accepts', () => {
    const points = [{ x: 0, y: 0 }, { x: 0, y: 1 / 3 }, { x: 1e-9, y: 40 }, { x: 72.123456, y: 40 }, { x: 72.123456, y: -20 }, { x: 300, y: -20 }]
    const steps = stepsFrom(points)
    expect(steps.filter((step) => step === '*')).toHaveLength(1)
    for (const step of steps) expect(step).toMatch(/^(\*|[vh]-?[0-9]+(\.[0-9]{1,2})?)$/)
    expect(steps).toEqual(['v40', '*', 'h-227.88'])
  })
})
