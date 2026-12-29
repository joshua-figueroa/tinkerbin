import { describe, expect, it } from 'vitest'
import { makeDrawing } from '@/test/fixtures'
import { beautify } from './beautify'
import { readDiagram } from './diagram'
import type { Diagram } from './diagram'
import { applyArrangement } from './edit'
import { wirePoints } from './geometry'
import type { Box, Point } from './geometry'
import { footprintOf, pinPoint, placeParts } from './placement'
import type { PlacedPart, PlacementSources } from './placement'

const board = makeDrawing({
  component_id: 'board', width: 274.5, height: 209,
  pins: [
    ...Array.from({ length: 14 }, (_, index) => ({ name: `${13 - index}`, x: 115.5 + index * 9.6, y: 9 })),
    ...['5V', 'GND.1', 'GND.2', 'VIN', 'A0', 'A1'].map((name, index) => ({ name, x: 150 + index * 9.6, y: 200 })),
  ],
})
const sources: PlacementSources = { drawings: new Map([['board', board]]), libraryAvailable: false, measurements: {} }
const uno = { id: 'uno', type: 'custom-uno', left: 7, top: 3, attrs: { component: 'board' } }
const box = (id: string, more: object = {}) => ({ id, type: `custom-${id}`, left: 20, top: 10, ...more })

const diagrams = {
  'a hub with six parts': {
    parts: [uno, ...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => box(id))],
    connections: ['a', 'b', 'c', 'd', 'e', 'f'].flatMap((id, index) => [
      [`uno:${index + 2}`, `${id}:OUT`, 'green', ['v-33', 'h12']], [`${id}:VCC`, 'uno:5V', 'red'], [`uno:GND.${1 + (index % 2)}`, `${id}:GND`, 'black', []],
    ]),
  },
  'a chain': {
    parts: [box('battery'), uno, box('relay'), box('pump')],
    connections: [['battery:+', 'uno:VIN', 'red'], ['battery:-', 'uno:GND.1', 'black'], ['uno:7', 'relay:IN', 'green'], ['relay:VCC', 'uno:5V', 'red'], ['relay:NO', 'pump:+', 'orange'], ['pump:-', 'uno:GND.2', 'black']],
  },
  'two groups and a spare part': {
    parts: [box('spare'), uno, box('led'), box('battery'), box('motor')],
    connections: [['uno:13', 'led:A', 'green'], ['uno:GND.1', 'led:C', 'black'], ['battery:+', 'motor:+', 'red'], ['battery:-', 'motor:-', 'black']],
  },
  'turned parts': {
    parts: [uno, box('left', { rotate: 90 }), box('right', { rotate: 270 }), box('over', { rotate: 180 })],
    connections: [['uno:2', 'left:A', 'green'], ['uno:3', 'left:B', 'blue'], ['uno:A0', 'right:A', 'green'], ['uno:A1', 'right:B', 'blue'], ['uno:12', 'over:A', 'green'], ['over:B', 'uno:11', 'blue']],
  },
  'a box with many pins': {
    parts: [uno, box('screen'), box('sensor'), box('turnedScreen', { rotate: 90 })],
    connections: [
      ...Array.from({ length: 10 }, (_, index) => [`uno:${index + 2}`, `screen:SIGNAL${index}`, 'green']),
      ...['A0', 'A1', '12', '13'].map((pin) => [`uno:${pin}`, `turnedScreen:SIGNAL${pin}`, 'blue']),
      ['sensor:OUT', 'uno:12', 'green'],
    ],
  },
}

function read(text: string): Diagram {
  const reading = readDiagram(text)
  if (reading.kind !== 'diagram') throw new Error('Not a readable diagram')
  return reading.diagram
}

function beautified(text: string): string {
  return applyArrangement(text, beautify(read(text), sources))
}

function legs(points: Point[]): [Point, Point][] {
  return points.slice(1).map((point, index): [Point, Point] => [points[index], point])
}

function crosses([a, b]: [Point, Point], { left, top, width, height }: Box): boolean {
  const slack = 0.1
  return Math.max(a.x, b.x) > left + slack && Math.min(a.x, b.x) < left + width - slack
    && Math.max(a.y, b.y) > top + slack && Math.min(a.y, b.y) < top + height - slack
}

function overlap(a: Box, b: Box): boolean {
  return a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height
}

function pinOf(items: PlacedPart[], partId: string, name: string): Point {
  const item = items.find((candidate) => candidate.part.id === partId)
  const pin = item?.pins.find((candidate) => candidate.name === name)
  if (!item || !pin) throw new Error(`No pin ${partId}:${name}`)
  return pinPoint(item, pin)
}

describe.each(Object.entries(diagrams))('beautifying %s', (_name, value) => {
  const text = JSON.stringify(value)
  const result = beautified(text)
  const items = placeParts(read(result), sources)

  it('gives every wire right angles and keeps it off every part', () => {
    for (const wire of read(result).wires) {
      const points = wirePoints(pinOf(items, wire.from.partId, wire.from.pin), pinOf(items, wire.to.partId, wire.to.pin), wire.instructions)
      for (const [a, b] of legs(points)) expect(Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeLessThan(0.05)
      for (const item of items) {
        const own = item.part.id === wire.from.partId || item.part.id === wire.to.partId
        // The first and last legs run from a pin to the edge of its own part.
        for (const leg of own ? legs(points).slice(1, -1) : legs(points)) expect(crosses(leg, footprintOf(item))).toBe(false)
      }
    }
  })

  it('does not overlap any parts', () => {
    const boxes = items.map(footprintOf)
    boxes.forEach((each, index) => {
      for (const other of boxes.slice(index + 1)) expect(overlap(each, other)).toBe(false)
    })
  })

  it('keeps every wire in the same pins, in the same colour and order', () => {
    const withoutSteps = (document: string) => (JSON.parse(document) as { connections: unknown[][] }).connections.map((connection) => connection.slice(0, 3))
    expect(withoutSteps(result)).toEqual(withoutSteps(text))
  })

  it('changes nothing the second time', () => {
    expect(result).not.toBe(text)
    expect(beautified(result)).toBe(result)
  })
})

describe.each([0, 90, 180, 270])('beautifying a box wired to a board, turned %i degrees', (rotate) => {
  it.each(Array.from({ length: 12 }, (_, index) => index + 3))('keeps all %i wires out of the box they end at', (count) => {
    for (const fromBoard of [true, false]) {
      const connections = Array.from({ length: count }, (_, index) => fromBoard ? [`uno:${index}`, `screen:P${index}`, ''] : [`screen:P${index}`, `uno:${index}`, ''])
      const result = beautified(JSON.stringify({ parts: [uno, box('screen', { rotate })], connections }))
      const items = placeParts(read(result), sources)
      const screen = footprintOf(items[1])
      for (const wire of read(result).wires) {
        const points = wirePoints(pinOf(items, wire.from.partId, wire.from.pin), pinOf(items, wire.to.partId, wire.to.pin), wire.instructions)
        for (const leg of legs(points)) expect(crosses(leg, screen)).toBe(false)
      }
    }
  })
})

describe('beautifying parts of the same odd size', () => {
  const small = makeDrawing({ component_id: 'small', width: 40.3, height: 50.7, pins: [{ name: 'A', x: 20, y: 50 }] })
  const smallSources: PlacementSources = { ...sources, drawings: new Map([['small', small], ['board', board]]) }
  const run = (text: string) => applyArrangement(text, beautify(read(text), smallSources))

  it('changes nothing the second time, wherever they start', () => {
    for (let seed = 0; seed < 80; seed += 1) {
      const place = (id: string, offset: number) => ({
        id, type: 'x', attrs: { component: 'small' }, rotate: seed % 2 ? 180 : 0,
        left: Math.round(((seed + offset) * 137.7) % 500), top: Math.round(((seed + offset) * 91.3) % 400),
      })
      const result = run(JSON.stringify({ parts: [place('a', 1), place('b', 7)], connections: [['a:A', 'b:A', '']] }))
      expect(run(result)).toBe(result)
    }
  })

  it('changes nothing the second time for a box and a board that are both upside down', () => {
    const result = run(JSON.stringify({ parts: [{ ...uno, rotate: 180 }, box('screen', { rotate: 180 })], connections: [['uno:2', 'screen:A', ''], ['uno:3', 'screen:B', '']] }))
    expect(run(result)).toBe(result)
  })
})

describe('beautifying a shield stacked on a board', () => {
  const shield = makeDrawing({ component_id: 'shield', width: 150, height: 120, pins: [{ name: 'M1', x: 2, y: 60 }, { name: '5V', x: 75, y: 118 }] })
  const stackSources: PlacementSources = { ...sources, drawings: new Map([['board', board], ['shield', shield]]) }
  const onBoard = { id: 'shield', type: 'custom-shield', left: 47, top: 43, attrs: { component: 'shield' } }
  const others = [box('ctrl'), uno, onBoard, box('motor'), box('a'), box('b'), box('c')]
  const wires = [['ctrl:1', 'a:1', ''], ['ctrl:2', 'b:1', ''], ['ctrl:3', 'c:1', ''], ['ctrl:4', 'uno:2', ''], ['shield:M1', 'motor:+', 'red']]
  const run = (text: string) => applyArrangement(text, beautify(read(text), stackSources))
  const partsOf = (text: string) => Object.fromEntries(read(text).parts.map((part) => [part.id, part]))

  it('keeps the shield where it is on the board and moves the two together', () => {
    const text = JSON.stringify({ parts: others, connections: wires })
    const result = run(text)
    const { uno: movedBoard, shield: movedShield } = partsOf(result)
    expect(movedBoard.left).not.toBe(7)
    expect([movedShield.left - movedBoard.left, movedShield.top - movedBoard.top]).toEqual([40, 40])
    expect(run(result)).toBe(result)
  })

  it('routes a wire from the shield out past the board under it', () => {
    const result = run(JSON.stringify({ parts: others, connections: wires }))
    const items = placeParts(read(result), stackSources)
    const wire = read(result).wires[4]
    const points = wirePoints(pinOf(items, 'shield', 'M1'), pinOf(items, 'motor', '+'), wire.instructions)
    for (const [a, b] of legs(points)) expect(Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeLessThan(0.05)
    const boardBox = footprintOf(items.find((item) => item.part.id === 'uno') as PlacedPart)
    for (const leg of legs(points).slice(1)) expect(crosses(leg, boardBox)).toBe(false)
  })

  it('takes a part off the board when a wire joins the two', () => {
    const result = run(JSON.stringify({ parts: others, connections: [...wires, ['shield:5V', 'uno:5V', 'red']] }))
    const [boardBox, shieldBox] = ['uno', 'shield'].map((id) => footprintOf(placeParts(read(result), stackSources).find((item) => item.part.id === id) as PlacedPart))
    expect(overlap(boardBox, shieldBox)).toBe(false)
  })

  it.each([['before', 0], ['after', 3]])('takes a part off the shield when a wire joins it to the board, listed %s them', (_where, place) => {
    const sensor = makeDrawing({ component_id: 'sensor', width: 60, height: 50, pins: [{ name: 'OUT', x: 30, y: 48 }] })
    const withSensor = { ...stackSources, drawings: new Map([...stackSources.drawings, ['sensor', sensor]]) }
    const onShield = { id: 'sensor', type: 'custom-sensor', left: 60, top: 60, attrs: { component: 'sensor' } }
    const text = JSON.stringify({ parts: others.toSpliced(place, 0, onShield), connections: [...wires, ['sensor:OUT', 'uno:3', 'green']] })
    const result = applyArrangement(text, beautify(read(text), withSensor))
    const { uno: movedBoard, shield: movedShield } = partsOf(result)
    expect([movedShield.left - movedBoard.left, movedShield.top - movedBoard.top]).toEqual([40, 40])
    const [boardBox, sensorBox] = ['uno', 'sensor'].map((id) => footprintOf(placeParts(read(result), withSensor).find((item) => item.part.id === id) as PlacedPart))
    expect(overlap(boardBox, sensorBox)).toBe(false)
  })

  it('does not take a box lying on a board for a shield', () => {
    const result = run(JSON.stringify({ parts: [uno, box('spare', { left: 60, top: 60 }), box('led')], connections: [['uno:13', 'led:A', '']] }))
    const [boardBox, spareBox] = ['uno', 'spare'].map((id) => footprintOf(placeParts(read(result), stackSources).find((item) => item.part.id === id) as PlacedPart))
    expect(overlap(boardBox, spareBox)).toBe(false)
  })
})

describe('beautify', () => {
  it('takes a wire straight out past the names of unknown pins, not across the pins beside it', () => {
    const text = JSON.stringify({ parts: [uno, box('led')], connections: [['uno:A1', 'led:A', 'green'], ...['W', 'X', 'Y', 'Z'].map((pin) => [`uno:${pin}`, `led:${pin}`, 'red'])] })
    const { left, top } = read(text).parts[0]
    const [wire] = read(beautified(text)).wires
    const [, next] = wirePoints({ x: left + 198, y: top + 200 }, { x: 0, y: 0 }, wire.instructions)
    expect(next.x).toBe(left + 198)
    expect(next.y).toBeGreaterThan(top + 209)
  })

  it('leaves hidden parts and the wires it cannot draw alone', () => {
    const text = JSON.stringify({
      parts: [uno, box('led'), box('ghost', { hide: true, left: 500 })],
      connections: [['uno:2', 'led:A', 'green'], ['ghost:A', 'led:C', 'black', ['v7']], ['uno:1', '$serialMonitor:RX', '', ['h3']], ['led:A', 'led:C', '', ['h9']]],
    })
    const result = JSON.parse(beautified(text)) as { parts: unknown[]; connections: unknown[] }
    const before = JSON.parse(text) as typeof result
    expect(result.parts[2]).toEqual(before.parts[2])
    expect(result.connections.slice(1)).toEqual(before.connections.slice(1))
  })
})
