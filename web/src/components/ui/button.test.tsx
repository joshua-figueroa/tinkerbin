import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { Button } from '@/components/ui/button'

test('renders a shadcn button through the @ alias', () => {
  render(<Button>Save changes</Button>)
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument()
})
