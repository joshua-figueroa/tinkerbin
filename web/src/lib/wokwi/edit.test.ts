import { describe, expect, it, test } from 'vitest'
import { readDiagram } from './diagram'
import type { Diagram } from './diagram'
import { addPart, addPinNames, addWire, applyArrangement, colourForWire, matchToComponent, movePart, moveWireEnd, recolourWire, removePart, removeWire, rotatePart } from './edit'

const text = JSON.stringify({
  version: 1,
  author: 'Someone',
  serialMonitor: { display: 'auto' },
  parts: [
    { id: 'uno', type: 'wokwi-arduino-uno', left: 0, top: 0, locked: true },
    { id: 'led1', type: 'wokwi-led', left: 300, top: 0, rotate: 270, attrs: { color: 'red' } },
  ],
  connections: [['broken'], ['uno:13', 'led1:A', 'green', ['v10']], ['uno:GND.1', 'led1:C', 'black']],
})

function read(edited: string): Diagram {
  const reading = readDiagram(edited)
  if (reading.kind !== 'diagram') throw new Error('The edit did not leave a readable diagram')
  return reading.diagram
}

describe('diagram edits', () => {
  it('moves a part to whole pixels and keeps everything it does not understand', () => {
    const document = JSON.parse(movePart(text, 'uno', { left: 12.6, top: -4.2 })) as Record<string, unknown>
    expect(document).toMatchObject({ version: 1, author: 'Someone', serialMonitor: { display: 'auto' } })
    expect(document.parts).toMatchObject([{ id: 'uno', left: 13, top: -4, locked: true }, { id: 'led1' }])
    expect(document.connections).toHaveLength(3)
  })

  it('writes one line for each part and connection', () => {
    const lines = movePart(text, 'uno', { left: 1, top: 1 }).split('\n')
    expect(lines.filter((line) => line.startsWith('    {"id"'))).toHaveLength(2)
    expect(lines).toContain('    ["uno:13","led1:A","green",["v10"]],')
  })

  it('turns a part a quarter turn and wraps at a full turn', () => {
    expect(read(rotatePart(text, 'uno')).parts[0].rotate).toBe(90)
    expect(read(rotatePart(text, 'led1')).parts[1].rotate).toBe(0)
  })

  it('removes a part with its wires', () => {
    const diagram = read(removePart(text, 'led1'))
    expect(diagram.parts.map((part) => part.id)).toEqual(['uno'])
    expect(diagram.wires).toEqual([])
  })

  it('adds a part under the first free ID', () => {
    const added = addPart(text, { type: 'wokwi-led', left: 10.4, top: 20, attrs: { color: 'blue' } })
    expect(added.id).toBe('led2')
    expect(read(added.text).parts[2]).toMatchObject({ id: 'led2', type: 'wokwi-led', left: 10, top: 20, attrs: { color: 'blue' } })
  })

  it('adds pins to a part without repeating any', () => {
    const once = addPinNames(text, 'uno', ['VCC', 'OUT'])
    expect(read(addPinNames(once, 'uno', ['OUT', 'GND'])).parts[0].attrs.pinNames).toBe('VCC,OUT,GND')
  })

  it('matches a part to a component and back, keeping its other attributes and wires', () => {
    const matched = matchToComponent(text, 'led1', 'component-1')
    expect(read(matched).parts[1].attrs).toEqual({ color: 'red', component: 'component-1' })
    expect(read(matched).wires).toHaveLength(2)
    expect(read(matchToComponent(matched, 'led1', null)).parts[1].attrs).toEqual({ color: 'red' })
  })

  it('adds a wire once, whichever way round it is drawn', () => {
    const from = { partId: 'uno', pin: '5V' }
    const to = { partId: 'led1', pin: 'A' }
    const once = addWire(text, from, to)
    expect(read(once).wires.at(-1)).toEqual({ from, to, colour: 'red', instructions: [] })
    expect(addWire(once, to, from)).toBe(once)
    expect(addWire(text, from, from)).toBe(text)
  })

  it('counts wires the way the drawing does, past entries that cannot be read', () => {
    expect(read(recolourWire(text, 0, 'blue')).wires.map((wire) => wire.colour)).toEqual(['blue', 'black'])
    const removed = removeWire(text, 0)
    expect(read(removed).wires.map((wire) => wire.colour)).toEqual(['black'])
    expect((JSON.parse(removed) as { connections: unknown[] }).connections[0]).toEqual(['broken'])
  })
})

test.each([
  ['GND.1', 'C', 'black'],
  ['5V', 'VCC', 'red'],
  ['VCC', 'GND', 'black'],
  ['13', 'A', 'green'],
  ['+', 'VIN', 'red'],
  ['+5V', '2', 'red'],
  ['12V', 'COM', 'red'],
  ['3V3.2', 'SDA', 'red'],
  ['VBUS', 'IN', 'red'],
  ['VBAT', 'IN', 'red'],
  ['VCC1', 'IN', 'red'],
  ['V5', 'IN', 'red'],
  ['VM', 'IN', 'red'],
  ['-', 'IN', 'black'],
  ['GND1', 'IN', 'black'],
  ['AGND', 'IN', 'black'],
  ['A+', 'B+', 'green'],
  ['VO', 'VS', 'green'],
  ['VRX', 'A0', 'green'],
])('a wire from %s to %s starts %s', (from, to, colour) => {
  expect(colourForWire({ partId: 'a', pin: from }, { partId: 'b', pin: to })).toBe(colour)
})

describe('applyArrangement', () => {
  const nowhere = new Map<string, { left: number; top: number }>()

  it('moves parts and changes routing steps, and nothing else', () => {
    const edited = applyArrangement(text, {
      positions: new Map([['uno', { left: 10.4, top: -20 }], ['led1', { left: 50, top: 60.6 }]]),
      steps: new Map([[0, []], [1, ['v5', '*', 'h-6']]]),
    })
    const document = JSON.parse(edited) as Record<string, unknown>
    expect(document).toMatchObject({ version: 1, author: 'Someone', serialMonitor: { display: 'auto' } })
    expect(document.parts).toEqual([
      { id: 'uno', type: 'wokwi-arduino-uno', left: 10, top: -20, locked: true },
      { id: 'led1', type: 'wokwi-led', left: 50, top: 61, rotate: 270, attrs: { color: 'red' } },
    ])
    expect(document.connections).toEqual([['broken'], ['uno:13', 'led1:A', 'green', []], ['uno:GND.1', 'led1:C', 'black', ['v5', '*', 'h-6']]])
  })

  it('returns the same text when nothing would change', () => {
    expect(applyArrangement(text, { positions: new Map([['led1', { left: 300, top: 0 }]]), steps: new Map([[0, ['v10']], [1, []]]) })).toBe(text)
    expect(applyArrangement(text, { positions: nowhere, steps: new Map() })).toBe(text)
  })

  it('moves only the first part with an ID, which is the one that is drawn', () => {
    const repeated = JSON.stringify({ parts: [{ id: 'a', type: 'x' }, { id: 'a', type: 'y', left: 7, top: 7 }], connections: [] })
    const { parts } = JSON.parse(applyArrangement(repeated, { positions: new Map([['a', { left: 1, top: 2 }]]), steps: new Map() })) as { parts: unknown[] }
    expect(parts).toEqual([{ id: 'a', type: 'x', left: 1, top: 2 }, { id: 'a', type: 'y', left: 7, top: 7 }])
  })
})

describe('moveWireEnd', () => {
  it('moves one end to another pin and keeps the colour, dropping bends made for the old pin', () => {
    const moved = JSON.parse(moveWireEnd(text, 0, 'to', { partId: 'led1', pin: 'C' })) as { connections: unknown[] }
    expect(moved.connections).toEqual([['broken'], ['uno:13', 'led1:C', 'green', []], ['uno:GND.1', 'led1:C', 'black']])
  })

  it('gives a wire the colour of its new pins, unless its colour was chosen by hand', () => {
    expect(read(moveWireEnd(text, 1, 'from', { partId: 'uno', pin: '5' })).wires[1]).toMatchObject({ from: { partId: 'uno', pin: '5' }, to: { partId: 'led1', pin: 'C' }, colour: 'green' })
    expect(read(moveWireEnd(text, 0, 'from', { partId: 'uno', pin: '5V' })).wires[0].colour).toBe('red')
    const chosen = recolourWire(text, 0, 'purple')
    expect(read(moveWireEnd(chosen, 0, 'from', { partId: 'uno', pin: '5V' })).wires[0].colour).toBe('purple')
  })

  it('changes nothing when the wire would join a pin to itself or repeat another wire', () => {
    expect(moveWireEnd(text, 0, 'to', { partId: 'uno', pin: '13' })).toBe(text)
    expect(moveWireEnd(text, 0, 'to', { partId: 'led1', pin: 'A' })).toBe(text)
    const twice = JSON.stringify({ parts: [], connections: [['a:1', 'b:1', ''], ['b:2', 'a:1', '']] })
    expect(moveWireEnd(twice, 1, 'from', { partId: 'b', pin: '1' })).toBe(twice)
  })
})
