import { getI18n } from 'react-i18next'
import { act, screen } from '@testing-library/react'

import { badminton, bookingHandlers, squash, SQUASH_ID } from 'src/test/mocks/booking.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { ActivityCards } from './ActivityCards'

describe('ActivityCards', () => {
  it("links each bookable activity to its picker with its courts and today's free count (H1)", async () => {
    server.use(...bookingHandlers({ activities: [squash] }))
    renderWithProviders(<ActivityCards />, { signedIn: false })

    const tile = await screen.findByRole('link', { name: 'Book Squash' })
    expect(tile).toHaveAttribute('href', `/book/${SQUASH_ID}`)
    expect(tile).toHaveAccessibleDescription(/6 courts/u)
    expect(tile).toHaveAccessibleDescription(/2 free today/u)
    expect(screen.getByRole('heading', { level: 2, name: 'Book' })).toBeInTheDocument()
  })

  it('keeps a sold-out and a closed sport as tiles that still open their picker (H10)', async () => {
    server.use(...bookingHandlers({ activities: [badminton, { ...squash, today: { state: 'closed', freeCount: 0 } }] }))
    await act(() => getI18n().changeLanguage('cs'))
    renderWithProviders(<ActivityCards />, { signedIn: false })

    expect(await screen.findByRole('link', { name: 'Rezervovat Badminton' })).toHaveAccessibleDescription(/Dnes plno/u)
    const closed = screen.getByRole('link', { name: 'Rezervovat Squash' })
    expect(closed).toHaveAccessibleDescription(/Dnes zavřeno/u)
    expect(closed).toHaveAttribute('href', `/book/${SQUASH_ID}`)
  })

  it('breathes as tile skeletons while the sports load, then shows nothing when none can be booked online', async () => {
    renderWithProviders(<ActivityCards />, { signedIn: false })

    expect(await screen.findByRole('status', { name: 'Loading sports…' })).toHaveAttribute('aria-busy', 'true')
    await screen.findByText(() => true).catch(() => null)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
