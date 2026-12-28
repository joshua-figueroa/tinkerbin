import { describe, expect, it } from 'vitest'
import { emptyDiagramText, readDiagram } from './diagram'

describe('readDiagram', () => {
  it('reads parts and wires', () => {
    const reading = readDiagram(JSON.stringify({
      version: 1,
      parts: [
        { id: 'uno', type: 'wokwi-arduino-uno', left: 10, top: -20.5 },
        { id: 'led1', type: 'wokwi-led', left: 100, top: 0, rotate: 90, hide: true, attrs: { color: 'red', flip: true, n: 2, bad: [1] } },
      ],
      connections: [
        ['uno:13', 'led1:A', 'green', ['v-10', '*', 'h5']],
        ['uno:GND.1', 'led1:C', 'black'],
      ],
    }))
    expect(reading).toEqual({
      kind: 'diagram',
      diagram: {
        parts: [
          { id: 'uno', type: 'wokwi-arduino-uno', left: 10, top: -20.5, rotate: 0, hidden: false, attrs: {} },
          { id: 'led1', type: 'wokwi-led', left: 100, top: 0, rotate: 90, hidden: true, attrs: { color: 'red', flip: 'true', n: '2' } },
        ],
        wires: [
          { from: { partId: 'uno', pin: '13' }, to: { partId: 'led1', pin: 'A' }, colour: 'green', instructions: ['v-10', '*', 'h5'] },
          { from: { partId: 'uno', pin: 'GND.1' }, to: { partId: 'led1', pin: 'C' }, colour: 'black', instructions: [] },
        ],
      },
    })
  })

  it('keeps colons after the first in the pin name', () => {
    const reading = readDiagram('{"parts":[],"connections":[["a:b:c","d:e",""]]}')
    expect(reading.kind === 'diagram' && reading.diagram.wires[0].from).toEqual({ partId: 'a', pin: 'b:c' })
  })

  it('skips entries it cannot draw instead of failing', () => {
    const reading = readDiagram(JSON.stringify({
      parts: [null, { id: 'a' }, { id: 'ok', type: 'x', left: 'far' }, { id: 'ok', type: 'duplicate' }, 7],
      connections: [null, ['nocolon', 'ok:1'], ['ok:1'], ['ok:1', 'ok:2', 3, 'v1']],
    }))
    expect(reading.kind === 'diagram' && reading.diagram).toEqual({
      parts: [{ id: 'ok', type: 'x', left: 0, top: 0, rotate: 0, hidden: false, attrs: {} }],
      wires: [{ from: { partId: 'ok', pin: '1' }, to: { partId: 'ok', pin: '2' }, colour: '', instructions: [] }],
    })
  })

  it('reports blank text, syntax errors and JSON that is not a diagram', () => {
    expect(readDiagram('  \n')).toEqual({ kind: 'empty' })
    expect(readDiagram('{"parts": [}')).toMatchObject({ kind: 'syntax-error', error: { line: 1, column: 12 } })
    expect(readDiagram('[]')).toMatchObject({ kind: 'not-a-diagram' })
    expect(readDiagram('{"parts": []}')).toMatchObject({ kind: 'not-a-diagram', message: 'The diagram needs a "connections" list.' })
    expect(readDiagram('{"connections": []}')).toMatchObject({ kind: 'not-a-diagram', message: 'The diagram needs a "parts" list.' })
  })

  it('offers an empty diagram that reads cleanly', () => {
    expect(readDiagram(emptyDiagramText)).toEqual({ kind: 'diagram', diagram: { parts: [], wires: [] } })
  })
})
