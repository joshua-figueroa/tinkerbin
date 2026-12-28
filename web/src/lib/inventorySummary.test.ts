import { expect, test } from 'vitest'
import { inventorySummaryText, summarizeInventory } from './inventorySummary'

test('counts kinds and pieces', () => {
  expect(summarizeInventory([{ quantity: 4 }, { quantity: 0 }, { quantity: 200 }]))
    .toEqual({ kinds: 3, pieces: 204 })
})

test.each([
  [{ kinds: 42, pieces: 613 }, false, '42 kinds of part, 613 pieces in the bin'],
  [{ kinds: 1, pieces: 1 }, false, '1 kind of part, 1 piece in the bin'],
  [{ kinds: 3, pieces: 20 }, true, '3 kinds of part, 20 pieces match this filter'],
  [{ kinds: 1, pieces: 1 }, true, '1 kind of part, 1 piece matches this filter'],
])('writes the summary sentence', (summary, filtered, expected) => {
  expect(inventorySummaryText(summary, filtered)).toBe(expected)
})
