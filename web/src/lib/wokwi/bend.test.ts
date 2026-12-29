import { describe, expect, it } from 'vitest'
import { dragLeg, draggableLegs, furthestDrag, reshapablePoints } from './bend'
import { wirePoints } from './geometry'
import type { Point } from './geometry'
import { stepsFrom } from './route'

const at = (x: number, y: number): Point => ({ x, y })

function legsOf(points: Point[]): string[] {
  return points.slice(1).map((point, index) => point.y === points[index].y ? `h${point.x - points[index].x}` : `v${point.y - points[index].y}`)
}

describe('reshapablePoints', () => {
  it('leaves a right-angled wire as it is', () => {
    const points = [at(0, 0), at(0, 40), at(100, 40)]
    expect(reshapablePoints(points)).toEqual(points)
  })

  it('gives a slanted wire a step in the middle, along its longer direction', () => {
    expect(reshapablePoints([at(0, 0), at(100, 40)])).toEqual([at(0, 0), at(50, 0), at(50, 40), at(100, 40)])
    expect(reshapablePoints([at(0, 0), at(40, -100)])).toEqual([at(0, 0), at(0, -50), at(40, -50), at(40, -100)])
  })

  it('keeps a short piece at a pin whose side follows its wire', () => {
    expect(reshapablePoints([at(0, 0), at(100, 0)], { from: true, to: true })).toEqual([at(0, 0), at(10, 0), at(90, 0), at(100, 0)])
    expect(reshapablePoints([at(0, 0), at(15, 0)], { from: true })).toEqual([at(0, 0), at(10, 0), at(15, 0)])
    expect(reshapablePoints([at(0, 0), at(8, 0)], { from: true })).toEqual([at(0, 0), at(8, 0)])
  })
})

describe('draggableLegs', () => {
  it('is every leg, except the one at a pin whose side follows its wire', () => {
    const points = reshapablePoints([at(0, 0), at(100, 0)], { from: true })
    expect(draggableLegs(points)).toEqual([0, 1])
    expect(draggableLegs(points, { from: true })).toEqual([1])
    expect(draggableLegs(points, { from: true, to: true })).toEqual([])
  })
})

describe('draggableLegs of a slanted wire', () => {
  it('is only the step in the middle, the one leg that touches the wire as drawn', () => {
    const slanted = [at(0, 0), at(100, 40)]
    expect(draggableLegs(reshapablePoints(slanted), {}, slanted)).toEqual([1])
    expect(draggableLegs(reshapablePoints(slanted, { from: true, to: true }), { from: true, to: true }, slanted)).toEqual([2])
    const square = [at(0, 0), at(0, 40), at(100, 40)]
    expect(draggableLegs(reshapablePoints(square), {}, square)).toEqual([0, 1])
  })
})

describe('furthestDrag', () => {
  const leavingLeft = [at(0, 0), at(-10, 0), at(-10, 120), at(200, 120), at(200, 0)]

  it('stops a leg from pulling the piece at a following pin back through its part', () => {
    expect(furthestDrag(leavingLeft, 1, 70, { from: true })).toBe(0)
    expect(furthestDrag(leavingLeft, 1, -40, { from: true })).toBe(-40)
    expect(furthestDrag([at(0, 0), at(-50, 0), at(-50, 120)], 1, 70, { from: true })).toBe(40)
    expect(furthestDrag([at(0, 90), at(0, 0), at(200, 0), at(200, 30)], 1, 50, { to: true })).toBe(20)
    expect(furthestDrag([at(0, 90), at(0, 0), at(200, 0), at(200, -30)], 1, -50, { to: true })).toBe(-20)
  })

  it('lets any other leg go anywhere', () => {
    expect(furthestDrag(leavingLeft, 1, 70)).toBe(70)
    expect(furthestDrag(leavingLeft, 2, -500, { from: true })).toBe(-500)
    expect(furthestDrag(leavingLeft, 2, -500, { from: true, to: true })).toBe(-110)
    expect(furthestDrag([at(0, 0), at(0, 40), at(100, 40), at(100, 0)], 1, -90, { from: true, to: true })).toBe(-30)
    expect(furthestDrag(reshapablePoints([at(0, 0), at(100, 0)], { from: true }), 1, 40, { from: true })).toBe(40)
  })
})

describe('dragLeg', () => {
  it('slides a leg between two legs that cross it, which stretch', () => {
    const dragged = dragLeg([at(0, 0), at(0, 40), at(100, 40), at(100, 90)], 1, -25)
    expect(dragged).toEqual([at(0, 0), at(0, 15), at(100, 15), at(100, 90)])
  })

  it('adds a corner at a pin, which cannot move', () => {
    expect(legsOf(dragLeg([at(0, 0), at(100, 0)], 0, 30))).toEqual(['v30', 'h100', 'v-30'])
    expect(legsOf(dragLeg([at(0, 0), at(0, 40), at(100, 40)], 0, 20))).toEqual(['h20', 'v40', 'h80'])
  })

  it('adds a corner beside a piece that runs the same way', () => {
    const points = reshapablePoints([at(0, 0), at(100, 0)], { from: true, to: true })
    expect(legsOf(dragLeg(points, 1, 40))).toEqual(['h10', 'v40', 'h80', 'v-40', 'h10'])
  })

  it.each([
    ['a straight wire', [at(0, 0), at(100, 0)], 0, 30, {}],
    ['a wire between two boxes', [at(0, 0), at(100, 0)], 1, 40, { from: true, to: true }],
    ['an L', [at(0, 0), at(0, 40), at(100, 40)], 1, -70, {}],
    ['a leg dragged back in line', [at(0, 0), at(0, 40), at(100, 40), at(100, 90)], 1, 50, {}],
    ['a box at the far end', [at(0, 0), at(60, 0), at(60, 80)], 0, 25, { to: true }],
  ])('can be written as steps that draw the same wire: %s', (_name, start, leg, distance, ends) => {
    const points = reshapablePoints(start, ends)
    const dragged = dragLeg(points, leg, distance)
    const drawn = wirePoints(dragged[0], dragged[dragged.length - 1], stepsFrom(dragged, ends))
    const corners = (path: Point[]) => reshapablePoints(path).map(({ x, y }) => `${Math.round(x)},${Math.round(y)}`)
    expect(corners(drawn)).toEqual(corners(dragged))
  })
})
