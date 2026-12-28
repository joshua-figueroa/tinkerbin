import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import type { Category } from '@/api/types'
import { CategoryFilter } from './CategoryFilter'

const categories: Category[] = ['sensor', 'passive']

test('shows All and one chip per category', () => {
  render(<CategoryFilter categories={categories} value={undefined} onChange={() => {}} />)
  expect(screen.getByRole('radio', { name: 'All' })).toBeChecked()
  expect(screen.getByRole('radio', { name: 'sensor' })).not.toBeChecked()
  expect(screen.getByRole('radio', { name: 'passive' })).not.toBeChecked()
})

test('selects a category', async () => {
  const onChange = vi.fn()
  render(<CategoryFilter categories={categories} value={undefined} onChange={onChange} />)
  await userEvent.click(screen.getByRole('radio', { name: 'sensor' }))
  expect(onChange).toHaveBeenCalledExactlyOnceWith('sensor')
})

test('returns to All when the active category is chosen again', async () => {
  const onChange = vi.fn()
  render(<CategoryFilter categories={categories} value="sensor" onChange={onChange} />)
  expect(screen.getByRole('radio', { name: 'sensor' })).toBeChecked()
  expect(screen.getByRole('radio', { name: 'All' })).not.toBeChecked()

  await userEvent.click(screen.getByRole('radio', { name: 'sensor' }))
  expect(onChange).toHaveBeenLastCalledWith(undefined)

  await userEvent.click(screen.getByRole('radio', { name: 'All' }))
  expect(onChange).toHaveBeenLastCalledWith(undefined)
  expect(onChange).toHaveBeenCalledTimes(2)
})

test('shows how many kinds each chip holds and totals them on All', () => {
  render(<CategoryFilter categories={categories} value={undefined} onChange={() => {}} counts={{ sensor: 3 }} />)
  expect(screen.getByRole('radio', { name: 'All, 3 kinds' })).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: 'sensor, 3 kinds' })).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: 'passive, 0 kinds' })).toBeInTheDocument()
})
