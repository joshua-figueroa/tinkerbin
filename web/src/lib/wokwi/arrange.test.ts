import { describe, expect, it } from 'vitest'
import { arrangeParts } from './arrange'
import type { ArrangeablePart } from './arrange'
import type { DiagramWire } from './diagram'
import type { Box } from './geometry'

type Pins = Record<string, [number, number]>

/** Pin positions are from the part's own corner. */
function part(id: string, box: Partial<Box> = {}, pins: Pins = {}): ArrangeablePart {
  const footprint = { left: 0, top: 0, width: 150, height: 80, ...box }
  return { id, footprint, pins: Object.entries(pins).map(([name, [x, y]]) => ({ name, x: footprint.left + x, y: footprint.top + y })) }
}

function wire(from: string, to: string): DiagramWire {
  const end = (text: string) => ({ partId: text.split(':')[0], pin: text.split(':')[1] })
  return { from: end(from), to: end(to), colour: 'green', instructions: [] }
}

function moved(parts: ArrangeablePart[], wires: DiagramWire[]): ArrangeablePart[] {
  const shifts = arrangeParts(parts, wires)
  return parts.map(({ id, footprint, pins }) => {
    const { x, y } = shifts.get(id) ?? { x: 0, y: 0 }
    return {
      id,
      footprint: { ...footprint, left: footprint.left + x, top: footprint.top + y },
      pins: pins.map((pin) => ({ ...pin, x: pin.x + x, y: pin.y + y })),
    }
  })
}

function after(parts: ArrangeablePart[], wires: DiagramWire[]): Record<string, Box & { right: number; bottom: number }> {
  return Object.fromEntries(moved(parts, wires).map(({ id, footprint }) => [id, {
    ...footprint, right: footprint.left + footprint.width, bottom: footprint.top + footprint.height,
  }]))
}

function gapBetween(a: Box, b: Box): number {
  const across = Math.max(a.left, b.left) - Math.min(a.left + a.width, b.left + b.width)
  const down = Math.max(a.top, b.top) - Math.min(a.top + a.height, b.top + b.height)
  return Math.max(across, down)
}

const boardPins: Pins = {
  2: [200, 5], 3: [190, 5], 4: [180, 5], 5: [170, 5], 6: [160, 5], 7: [150, 5], 13: [80, 5],
  '5V': [120, 195], 'GND.1': [130, 195], A0: [180, 195],
}
const board = part('board', { left: 13, top: 27, width: 280, height: 200 }, boardPins)

const longRow = {
  parts: [board, ...[2, 3, 4, 5, 6, 7].map((pin) => part(`on${pin}`))],
  wires: [2, 3, 4, 5, 6, 7].map((pin) => wire(`board:${pin}`, `on${pin}:A`)),
}
const chain = {
  parts: [part('hub'), part('relay', { width: 90 }), part('pump'), part('lamp')],
  wires: [wire('hub:A', 'relay:IN'), wire('hub:B', 'relay:VCC'), wire('hub:C', 'lamp:A'), wire('relay:NO', 'pump:+')],
}
const twoGroups = {
  parts: [part('spare'), board, part('led'), part('battery'), part('motor'), part('sensor')],
  wires: [wire('board:13', 'led:A'), wire('board:A0', 'sensor:S'), wire('battery:+', 'motor:+')],
}
const loose = { parts: Array.from({ length: 6 }, (_, index) => part(`loose${index}`, { left: 30, top: 40, height: 60 + index * 10 })), wires: [] }
const crowd = {
  parts: [board, ...Array.from({ length: 20 }, (_, index) => part(`p${index}`, { left: index, width: 40 + ((index * 53) % 200), height: 30 + ((index * 37) % 150) }))],
  wires: Array.from({ length: 20 }, (_, index) => index < 14
    ? wire(`board:${Object.keys(boardPins)[index % 10]}`, `p${index}:A`)
    : wire(`p${index - 14}:B`, `p${index}:A`)),
}

describe('arrangeParts', () => {
  it('keeps the hub still and puts parts on the side of the pins they use', () => {
    const result = after([part('low'), part('high'), board], [wire('board:13', 'high:A'), wire('low:A', 'board:A0')])
    expect(result.board).toMatchObject({ left: 13, top: 27 })
    expect(result.high.bottom).toBeLessThan(result.board.top)
    expect(result.low.top).toBeGreaterThan(result.board.bottom)
  })

  it('goes by the signal pin when a part also uses power and ground', () => {
    const result = after([board, part('sensor')], [wire('board:5V', 'sensor:VCC'), wire('board:GND.1', 'sensor:GND'), wire('board:7', 'sensor:OUT')])
    expect(result.sensor.bottom).toBeLessThan(result.board.top)
  })

  it('orders a row by hub pin', () => {
    const result = after([board, part('right'), part('left')], [wire('board:2', 'right:A'), wire('board:13', 'left:A')])
    expect(result.left.right).toBeLessThan(result.right.left)
    expect(result.left.bottom).toBeLessThan(result.board.top)
  })

  it('moves the ends of a long row to the sides', () => {
    const { board: hub, ...others } = after(longRow.parts, longRow.wires)
    const above = Object.values(others).filter((box) => box.bottom < hub.top && box.right > hub.left && box.left < hub.right)
    const beside = Object.values(others).filter((box) => box.right < hub.left || box.left > hub.right)
    expect(above.length).toBeGreaterThan(0)
    expect(above.length).toBeLessThanOrEqual(3)
    expect(beside.length).toBeGreaterThanOrEqual(3)
  })

  it('puts a part that hangs off another part beyond it', () => {
    const result = after(chain.parts, chain.wires)
    expect(result.relay.left).toBeGreaterThan(result.hub.right)
    expect(result.pump.left).toBeGreaterThan(result.relay.right)
  })

  it('spreads parts around a hub with no fixed pins', () => {
    const result = after(['hub', 'a', 'b', 'c', 'd'].map((id) => part(id)), ['a', 'b', 'c', 'd'].map((id) => wire(`hub:${id}`, `${id}:1`)))
    expect(result.a.left).toBeGreaterThan(result.hub.right)
    expect(result.b.right).toBeLessThan(result.hub.left)
    expect(result.c.top).toBeGreaterThan(result.hub.bottom)
    expect(result.d.bottom).toBeLessThan(result.hub.top)
  })

  it('leaves a wider gap for more wires', () => {
    const result = after([part('hub', { width: 200 }), part('screen')], Array.from({ length: 12 }, (_, index) => wire(`hub:${index}`, `screen:${index}`)))
    expect(result.screen.left - result.hub.right).toBeGreaterThanOrEqual(150)
  })

  it('puts a second group and loose parts underneath', () => {
    const result = after(twoGroups.parts, twoGroups.wires)
    const firstGroupBottom = Math.max(result.board.bottom, result.led.bottom, result.sensor.bottom)
    expect(result.board).toMatchObject({ left: 13, top: 27 })
    expect(Math.min(result.battery.top, result.motor.top)).toBeGreaterThan(firstGroupBottom)
    expect(result.spare.top).toBeGreaterThan(Math.max(result.battery.bottom, result.motor.bottom))
  })

  it('lays out parts with no wires in rows, starting from the first', () => {
    const result = after(loose.parts, loose.wires)
    expect(result.loose0).toMatchObject({ left: 30, top: 40 })
    expect(result.loose1.top).toBe(40)
    expect(result.loose1.left).toBeGreaterThan(result.loose0.right)
    expect(result.loose3.left).toBe(30)
    expect(result.loose3.top).toBeGreaterThan(result.loose2.bottom)
  })

  it('ignores wires to the serial monitor, to missing parts and from a part to itself', () => {
    const parts = [part('a'), part('b')]
    const ignored = [wire('a:TX', '$serialMonitor:RX'), wire('b:1', 'ghost:1'), wire('b:1', 'b:2')]
    expect(arrangeParts(parts, ignored)).toEqual(arrangeParts(parts, []))
  })

  const setups = { longRow, chain, twoGroups, loose, crowd }

  it.each(Object.entries(setups))('never overlaps parts (%s)', (_name, { parts, wires }) => {
    const boxes = Object.values(after(parts, wires))
    boxes.forEach((box, index) => {
      for (const other of boxes.slice(index + 1)) expect(gapBetween(box, other)).toBeGreaterThanOrEqual(30)
    })
  })

  it.each(Object.entries(setups))('changes nothing the second time (%s)', (_name, { parts, wires }) => {
    expect(arrangeParts(parts, wires).size).toBeGreaterThan(0)
    expect(arrangeParts(moved(parts, wires), wires)).toEqual(new Map())
  })

  describe('with a shield stacked on a board', () => {
    const shield = part('shield', { left: 300, top: 320, width: 150, height: 120 }, { M1: [0, 60] })
    const mega = { ...part('mega', { left: 310, top: 300, width: 300, height: 200 }, { A0: [150, 195] }), riders: [shield] }

    it('arranges around the two as one part, going by the pins of both', () => {
      const result = after([mega, part('motor'), part('sensor')], [wire('shield:M1', 'motor:+'), wire('motor:-', 'shield:M1'), wire('mega:A0', 'sensor:S')])
      expect(result.motor.right).toBeLessThan(300)
      expect(result.sensor.top).toBeGreaterThan(500)
    })

    it('moves the two together', () => {
      const shifts = arrangeParts([part('first'), mega], [])
      expect(shifts.get('mega')).toBeDefined()
      expect(shifts.get('shield')).toEqual(shifts.get('mega'))
    })

    it('does not count a wire between the two', () => {
      expect(arrangeParts([mega], [wire('shield:M1', 'mega:A0')])).toEqual(new Map())
    })
  })

  it('has nothing to move without parts', () => {
    expect(arrangeParts([], [])).toEqual(new Map())
  })
})
