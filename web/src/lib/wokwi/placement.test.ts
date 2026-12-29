import { describe, expect, it } from 'vitest'
import { makeDrawing } from '@/test/fixtures'
import { readDiagram } from './diagram'
import type { Diagram } from './diagram'
import { footprintOf, placeParts } from './placement'
import type { PlacementSources } from './placement'

const boxesOnly: PlacementSources = { drawings: new Map(), libraryAvailable: false, measurements: {} }

function diagramFrom(value: unknown): Diagram {
  const reading = readDiagram(JSON.stringify(value))
  if (reading.kind !== 'diagram') throw new Error('The test diagram did not read as a diagram')
  return reading.diagram
}

describe('placeParts', () => {
  it('does not move the pins when bends are added that leave by the same side', () => {
    const parts = [{ id: 'l', type: 'a', left: -200, top: -400 }, { id: 'r', type: 'a', left: 200, top: -400 }, { id: 'batt', type: 'b', left: 0, top: 0 }]
    const straight = diagramFrom({ parts, connections: [['batt:+', 'r:1', 'red'], ['l:1', 'batt:-', 'black']] })
    const bent = diagramFrom({ parts, connections: [['batt:+', 'r:1', 'red', ['v-20']], ['l:1', 'batt:-', 'black', ['*', 'v-20']]] })
    const pinsOf = (diagram: Diagram) => placeParts(diagram, boxesOnly)[2].pins
    expect(pinsOf(bent)).toEqual(pinsOf(straight))
    expect(pinsOf(bent).map((pin) => pin.y)).toEqual([0, 0])
  })
})

describe('footprintOf', () => {
  function footprint(rotate: number, connections: string[][] = []) {
    const drawing = makeDrawing({ width: 100, height: 40, pins: [{ name: 'A', x: 0, y: 0 }] })
    const drawn = { id: 'drawn', type: 'x', left: 0, top: 0, rotate, attrs: { component: drawing.component_id } }
    const diagram = diagramFrom({ parts: [drawn, { id: 'box', type: 'b' }], connections })
    return footprintOf(placeParts(diagram, { ...boxesOnly, drawings: new Map([[drawing.component_id, drawing]]) })[0])
  }

  it('covers a turned part', () => {
    const box = footprint(90)
    expect(box.left).toBeCloseTo(30)
    expect(box.top).toBeCloseTo(-30)
    expect(box.width).toBeCloseTo(40)
    expect(box.height).toBeCloseTo(100)
  })

  it('covers the names of pins the part does not have, turned with it', () => {
    const unknownPin = [['drawn:X', 'box:1', '']]
    expect(footprint(0, unknownPin).height).toBeGreaterThan(40)
    const upsideDown = footprint(180, unknownPin)
    expect(upsideDown.top).toBeLessThan(0)
    expect(upsideDown.top + upsideDown.height).toBeCloseTo(40)
  })
})
