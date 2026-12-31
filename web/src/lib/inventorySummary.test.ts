import { expect, test } from 'vitest'
import { inventorySummaryText } from './inventorySummary'

test.each([
  [{ kinds: 42, pieces: 613 }, false, '42 kinds of part, 613 pieces in the bin'],
  [{ kinds: 1, pieces: 1 }, false, '1 kind of part, 1 piece in the bin'],
  [{ kinds: 3, pieces: 20 }, true, '3 kinds of part, 20 pieces match this filter'],
  [{ kinds: 1, pieces: 1 }, true, '1 kind of part, 1 piece matches this filter'],
])('writes the summary sentence', (summary, filtered, expected) => {
  expect(inventorySummaryText(summary, filtered)).toBe(expected)
})

test('says where the pieces are when one place is counted', () => {
  expect(inventorySummaryText({ kinds: 30, pieces: 31 }, false, 'in Main Bin')).toBe('30 kinds of part, 31 pieces in Main Bin')
})
