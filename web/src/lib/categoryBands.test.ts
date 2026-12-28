import { expect, test } from 'vitest'
import { categoryValues } from '@/api/types'
import { categoryBandColor } from './categoryBands'

test('maps categories to resistor band colours in order', () => {
  expect(categoryValues.map(categoryBandColor)).toEqual([
    '#1B1B1B', '#7A4A21', '#C8372D', '#E8791C', '#EFC71D',
    '#2E8B4E', '#2B5FB8', '#7B4BA8', '#8A9390', '#FFFFFF',
  ])
})

test('falls back to the other band for an unknown category', () => {
  expect(categoryBandColor('connector')).toBe('#FFFFFF')
})
