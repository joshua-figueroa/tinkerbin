import { render, screen, waitFor } from '@testing-library/react'
import { expect, test } from 'vitest'
import { readDiagram } from '@/lib/wokwi/diagram'
import type { Diagram } from '@/lib/wokwi/diagram'
import { WiringDiagram } from './WiringDiagram'

function diagramFrom(value: unknown): Diagram {
  const reading = readDiagram(JSON.stringify(value))
  if (reading.kind !== 'diagram') throw new Error('The test diagram did not read as a diagram')
  return reading.diagram
}

function wire(container: HTMLElement, ends: string): Element | null {
  return container.querySelector(`[data-wire="${ends}"]`)
}

test('draws known parts from the bundled library and a wire between their pins', async () => {
  const { container } = render(<WiringDiagram diagram={diagramFrom({
    version: 1,
    parts: [
      { id: 'uno', type: 'wokwi-arduino-uno', left: 0, top: 0 },
      { id: 'led1', type: 'wokwi-led', left: 300, top: -40, attrs: { color: 'blue', onclick: 'alert(1)', style: 'position:fixed' } },
    ],
    connections: [['uno:13', 'led1:A', 'green', ['v-20', '*', 'h4']], ['uno:GND.1', 'led1:C', 'black']],
  })} />)

  await waitFor(() => expect(wire(container, 'uno:13 led1:A')).not.toBeNull())
  expect(wire(container, 'uno:GND.1 led1:C')).not.toBeNull()
  expect(screen.getByRole('img', { name: 'Wiring diagram with 2 parts and 2 wires' })).toBeInTheDocument()

  const led = container.querySelector('wokwi-led')
  expect(led).not.toBeNull()
  expect(led).toHaveAttribute('color', 'blue')
  // Diagram text is untrusted: handlers and styling never reach the element.
  expect(led).not.toHaveAttribute('onclick')
  expect(led).not.toHaveAttribute('style')
  expect(container.querySelector('wokwi-arduino-uno')).not.toBeNull()
  expect(container.querySelector('[data-placeholder-for]')).toBeNull()
  expect(container.querySelector('[data-unknown-pin]')).toBeNull()

  const stroke = wire(container, 'uno:13 led1:A')?.querySelectorAll('polyline')[1]
  expect(stroke).toHaveAttribute('stroke', 'green')
  // Pin, one step from each end, a corner, pin.
  expect(stroke?.getAttribute('points')?.split(' ').length).toBeGreaterThanOrEqual(4)
})

test('shows a part the library does not know as a labelled box with the pins its wires use', async () => {
  const { container } = render(<WiringDiagram diagram={diagramFrom({
    parts: [
      { id: 'uno', type: 'wokwi-arduino-uno' },
      { id: 'bb1', type: 'wokwi-breadboard-half', left: 0, top: 240 },
      { id: 'laser', type: 'my-laser-module', left: 400, top: 0 },
    ],
    connections: [['uno:5V', 'bb1:tp.1', 'red'], ['uno:GND.1', 'laser:GND', 'black'], ['laser:S', 'uno:7', '']],
  })} />)

  await waitFor(() => expect(wire(container, 'uno:5V bb1:tp.1')).not.toBeNull())
  const breadboard = container.querySelector('[data-placeholder-for="wokwi-breadboard-half"]')
  expect(breadboard).toHaveTextContent('breadboard-half')
  expect(breadboard).toHaveTextContent('bb1 · no drawing')
  expect(breadboard).toHaveTextContent('tp.1')
  const laser = container.querySelector('[data-placeholder-for="my-laser-module"]')
  expect(laser).toHaveTextContent('my-laser-module')
  expect(laser).toHaveTextContent('GND')
  expect(laser).toHaveTextContent('S')
  expect(wire(container, 'laser:S uno:7')).not.toBeNull()
})

test.each([
  ['above', { left: 0, top: -400 }, 0, ['bottom', 'top']],
  ['to the right', { left: 500, top: 0 }, 0, ['left', 'right']],
  ['above a part turned a quarter clockwise', { left: 0, top: -400 }, 90, ['bottom', 'left']],
])('a box puts its pins on the side facing a part %s', async (_where, place, rotate, sides) => {
  const { container } = render(<WiringDiagram diagram={diagramFrom({
    parts: [{ id: 'board', type: 'custom-board', ...place }, { id: 'batt', type: 'custom-battery-4aa', left: 0, top: 0, rotate }],
    connections: [['board:VIN', 'batt:+', 'red'], ['batt:-', 'board:GND', 'black']],
  })} />)

  await waitFor(() => expect(wire(container, 'board:VIN batt:+')).not.toBeNull())
  const sidesOf = (type: string) => Array.from(container.querySelectorAll(`[data-placeholder-for="${type}"] [data-pin-side]`), (pin) => pin.getAttribute('data-pin-side'))
  expect(sidesOf('custom-board')).toEqual([sides[0], sides[0]])
  expect(sidesOf('custom-battery-4aa')).toEqual([sides[1], sides[1]])
})

test('a box follows the first step of a wire that has its own route', async () => {
  const { container } = render(<WiringDiagram diagram={diagramFrom({
    parts: [{ id: 'board', type: 'custom-board', left: 0, top: -400 }, { id: 'batt', type: 'custom-battery-4aa', left: 0, top: 0 }],
    connections: [['board:VIN', 'batt:+', 'red', ['*', 'h40']]],
  })} />)

  await waitFor(() => expect(wire(container, 'board:VIN batt:+')).not.toBeNull())
  expect(container.querySelector('[data-placeholder-for="custom-battery-4aa"] [data-pin-side]')).toHaveAttribute('data-pin-side', 'right')
})

test('marks a pin the part does not have instead of dropping the wire', async () => {
  const { container } = render(<WiringDiagram diagram={diagramFrom({
    parts: [{ id: 'uno', type: 'wokwi-arduino-uno' }, { id: 'led1', type: 'wokwi-led', left: 300 }],
    connections: [['uno:D99', 'led1:A', 'green']],
  })} />)

  await waitFor(() => expect(wire(container, 'uno:D99 led1:A')).not.toBeNull())
  expect(container.querySelector('[data-unknown-pin="D99"]')).toHaveTextContent('D99 (pin not on this part)')
})

test('lists every connection as text, including ones that cannot be drawn', async () => {
  const { container } = render(<WiringDiagram diagram={diagramFrom({
    parts: [{ id: 'uno', type: 'wokwi-arduino-uno' }],
    connections: [['uno:0', '$serialMonitor:TX', ''], ['uno:13', 'ghost:A', 'red']],
  })} />)

  expect(await screen.findByText(/uno:0/)).toHaveTextContent('uno:0 →to $serialMonitor:TX')
  expect(screen.getByText(/uno:13/)).toHaveTextContent('no part called ghost')
  await waitFor(() => expect(container.querySelector('wokwi-arduino-uno')).not.toBeNull())
  expect(container.querySelector('[data-wire]')).toBeNull()
})

test('says when a diagram has no wires', async () => {
  render(<WiringDiagram diagram={{ parts: [], wires: [] }} />)
  expect(screen.getByText('No wires yet.')).toBeInTheDocument()
  expect(await screen.findByRole('img', { name: 'Wiring diagram with 0 parts and 0 wires' })).toBeInTheDocument()
})
