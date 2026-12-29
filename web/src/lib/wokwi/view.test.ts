import { describe, expect, test } from 'vitest'
import { fitView, nextZoomLevel, panBy, pinchView, revealBox, wheelZoomFactor, zoomAt } from './view'
import type { View } from './view'

function onScreen(view: View, point: { x: number; y: number }) {
  return { x: view.x + point.x * view.scale, y: view.y + point.y * view.scale }
}

const canvas = { width: 1000, height: 500 }

describe('fitView', () => {
  test.each([
    ['a small diagram stays at full size', { left: 0, top: 0, width: 200, height: 100 }, 1],
    ['a wide diagram shrinks to the width', { left: -50, top: 20, width: 2000, height: 100 }, 0.5],
    ['a tall diagram shrinks to the height left between the insets', { left: 0, top: -300, width: 100, height: 800 }, 0.5],
    ['a huge diagram shrinks past the smallest zoom level', { left: 0, top: 0, width: 10000, height: 10 }, 0.1],
  ])('%s, in the middle', (_, bounds, scale) => {
    const view = fitView(bounds, canvas, { x: 0, y: 50 })
    expect(view.scale).toBeCloseTo(scale)
    const middle = onScreen(view, { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 })
    expect(middle.x).toBeCloseTo(500)
    expect(middle.y).toBeCloseTo(250)
  })

  test('uses full size while the canvas has not been measured', () => {
    expect(fitView({ left: 0, top: 0, width: 400, height: 300 }, { width: 0, height: 0 }, { x: 0, y: 50 }).scale).toBe(1)
  })
})

describe('zoomAt', () => {
  test('keeps what is under the pointer where it is', () => {
    const view = { x: 40, y: -10, scale: 0.8 }
    const pointer = { x: 300, y: 200 }
    const under = { x: (300 - 40) / 0.8, y: (200 + 10) / 0.8 }
    const zoomed = zoomAt(view, pointer, 2)
    expect(zoomed.scale).toBe(2)
    expect(onScreen(zoomed, under).x).toBeCloseTo(300)
    expect(onScreen(zoomed, under).y).toBeCloseTo(200)
  })

  test.each([
    ['no closer than 400%', 3, 9, 4],
    ['no further than 25%', 0.5, 0.01, 0.25],
    ['no further out than a fit that is already below 25%', 0.1, 0.05, 0.1],
    ['back in from a fit below 25%', 0.1, 0.15, 0.15],
  ])('goes %s', (_, from, to, expected) => {
    expect(zoomAt({ x: 0, y: 0, scale: from }, { x: 5, y: 5 }, to).scale).toBe(expected)
  })
})

test.each([
  [1, 'in', 1.25],
  [1, 'out', 0.8],
  [0.73, 'in', 0.8],
  [0.73, 'out', 0.67],
  [4, 'in', null],
  [0.25, 'out', null],
  [0.1, 'in', 0.25],
  [0.1, 'out', null],
] as const)('from %s, zooming %s goes to %s', (scale, direction, expected) => {
  expect(nextZoomLevel(scale, direction)).toBe(expected)
})

test('panning moves the view and keeps the zoom', () => {
  expect(panBy({ x: 10, y: 20, scale: 2 }, { x: -5, y: 7 })).toEqual({ x: 5, y: 27, scale: 2 })
})

test('a pinch zooms by how far the fingers spread and follows their middle', () => {
  const view = { x: 0, y: 0, scale: 1 }
  const pinched = pinchView(view, [{ x: 100, y: 100 }, { x: 200, y: 100 }], [{ x: 100, y: 150 }, { x: 300, y: 150 }])
  expect(pinched.scale).toBe(2)
  expect(onScreen(pinched, { x: 150, y: 100 })).toEqual({ x: 200, y: 150 })
})

test('two fingers on one spot do not break the zoom', () => {
  const pinched = pinchView({ x: 0, y: 0, scale: 1 }, [{ x: 1, y: 1 }, { x: 1, y: 1 }], [{ x: 0, y: 0 }, { x: 50, y: 0 }])
  expect(pinched.scale).toBe(1)
})

test('one notch of a mouse wheel zooms by a modest step, and a trackpad pinch by less', () => {
  expect(wheelZoomFactor(-100)).toBeGreaterThan(1.1)
  expect(wheelZoomFactor(-100)).toBeLessThan(1.4)
  expect(wheelZoomFactor(-2)).toBeGreaterThan(1)
  expect(wheelZoomFactor(-2)).toBeLessThan(1.05)
  expect(wheelZoomFactor(100)).toBeCloseTo(1 / wheelZoomFactor(-100))
})

describe('revealBox', () => {
  const view = { x: 0, y: 0, scale: 1 }

  test.each([
    ['inside the canvas', { left: 100, top: 100, width: 50, height: 50 }],
    ['partly off the edge', { left: 960, top: 100, width: 100, height: 50 }],
    ['a pin at the very edge', { left: 1000, top: 100, width: 0, height: 0 }],
  ])('leaves the view alone for something %s', (_, box) => {
    expect(revealBox(view, box, canvas)).toBe(view)
  })

  test.each([
    ['below', { left: 100, top: 700, width: 50, height: 50 }],
    ['to the left', { left: -400, top: 100, width: 50, height: 50 }],
    ['nearly all off the right', { left: 995, top: 100, width: 100, height: 50 }],
  ])('moves just far enough to show all of something %s', (_, box) => {
    const revealed = revealBox(view, box, canvas)
    expect(revealed.scale).toBe(1)
    const corner = onScreen(revealed, { x: box.left, y: box.top })
    expect(corner.x).toBeGreaterThanOrEqual(0)
    expect(corner.y).toBeGreaterThanOrEqual(0)
    expect(corner.x + box.width).toBeLessThanOrEqual(canvas.width)
    expect(corner.y + box.height).toBeLessThanOrEqual(canvas.height)
  })

  test('puts something bigger than the canvas in the middle', () => {
    const revealed = revealBox(view, { left: 3000, top: 0, width: 2000, height: 100 }, canvas)
    expect(onScreen(revealed, { x: 4000, y: 0 }).x).toBe(500)
  })

  test('waits until the canvas has been measured', () => {
    expect(revealBox(view, { left: 3000, top: 0, width: 20, height: 10 }, { width: 0, height: 0 })).toBe(view)
  })
})
