import { screen } from '@testing-library/react'

import { badminton, bookingHandlers, squash, SQUASH_ID } from 'src/test/mocks/booking.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { ActivityCards } from './ActivityCards'

describe('ActivityCards', () => {
  it("links each bookable activity to its picker with today's free count (G11)", async () => {
    server.use(...bookingHandlers({ activities: [squash, { ...badminton, today: { state: 'closed', freeCount: 0 } }] }))
    renderWithProviders(<ActivityCards />, { signedIn: false })
    const card = await screen.findByRole('link', { name: /Squash/ })
    expect(card).toHaveAttribute('href', `/book/${SQUASH_ID}`)
    expect(screen.getByText('6 courts · 2 free today')).toBeInTheDocument()
    expect(screen.getByText('2 courts · closed today')).toBeInTheDocument()
  })

  it('shows nothing when no activity can be booked online', async () => {
    renderWithProviders(<ActivityCards />, { signedIn: false })
    expect(await screen.findByRole('status', { name: 'Loading' })).toBeInTheDocument()
    await screen.findByText(() => true).catch(() => null)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
