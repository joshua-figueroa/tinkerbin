import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { LoadingStatus } from './LoadingStatus'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

test('shows nothing for a wait that is over in a moment, but still announces it', () => {
  const { container } = render(<LoadingStatus label="Saving…" />)
  expect(screen.getByRole('status')).toHaveTextContent('Saving…')
  expect(screen.getByRole('status')).toHaveClass('sr-only')
  expect(container.querySelector('svg')).toBeNull()

  act(() => { vi.advanceTimersByTime(250) })
  expect(screen.getByRole('status')).not.toHaveClass('sr-only')
  expect(container.querySelector('svg')).not.toBeNull()
})

test('keeps a button\'s usual label until the wait is worth mentioning', () => {
  render(<button type="button"><LoadingStatus size="inline" label="Saving…" instead="Save changes" /></button>)
  expect(screen.getByRole('button', { name: 'Saving…' })).toHaveTextContent('Save changes')

  act(() => { vi.advanceTimersByTime(250) })
  expect(screen.getByRole('button', { name: 'Saving…' })).not.toHaveTextContent('Save changes')
})
