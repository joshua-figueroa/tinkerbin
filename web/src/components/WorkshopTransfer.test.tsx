import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { publishWorkshop } from '@/api/workshopState'
import { WorkshopBanner } from './WorkshopTransfer'

const oneDay = 24 * 60 * 60 * 1000

test.each([
  { daysLeft: 14, shown: false },
  { daysLeft: 4, shown: false },
  { daysLeft: 2, shown: true },
])('with $daysLeft days left, the banner shows the expiry date: $shown', ({ daysLeft, shown }) => {
  publishWorkshop({
    mode: 'hosted', active: true, id: 'workshop', generation: 1, revision: 1, started_with_samples: true, scope: 'scope',
    expires_at: new Date(Date.now() + daysLeft * oneDay).toISOString(),
  })
  render(<WorkshopBanner onOpen={() => {}} />)
  const banner = screen.getByRole('complementary', { name: 'Your workshop' })
  if (shown) expect(banner).toHaveTextContent('expires')
  else expect(banner).not.toHaveTextContent('expires')
})
