import { Route, Routes, useLocation } from 'react-router'
import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { BOOK_ACTIVITY_ROUTE } from 'src/app/routes'
import { bookingHandlers, dayOf, priceHandler, SQUASH_ID } from 'src/test/mocks/booking.mock'
import { customerMe, meHandler } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { pickerPath } from 'src/utils/bookingPaths'
import { addDays, centreToday } from 'src/utils/localTime'

import { BookingView } from './BookingView'

const today = () => centreToday('Europe/Prague')

const Search = () => <output aria-label="search">{useLocation().search}</output>

const renderChips = (date: string, extra = '') =>
  renderWithProviders(
    <Routes>
      <Route
        path={BOOK_ACTIVITY_ROUTE}
        element={
          <>
            <BookingView />
            <Search />
          </>
        }
      />
    </Routes>,
    { route: `${pickerPath(SQUASH_ID, date)}${extra}`, signedIn: true },
  )

const search = () => new URLSearchParams(screen.getByRole('status', { name: 'search' }).textContent)

describe('Back to today in the date row (owner 2026-10-31)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    server.use(
      ...bookingHandlers({ day: (date) => dayOf(date, { free: { 2: [1080, 1110] } }) }),
      priceHandler(),
      meHandler(() => customerMe),
    )
  })

  it('does not offer today on today', async () => {
    renderChips(today())
    expect(await screen.findByRole('button', { name: 'Other date' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Today' })).not.toBeInTheDocument()
  })

  it("does not offer today while today's chip is in the row", async () => {
    renderChips(addDays(today(), 6))
    expect(await screen.findByRole('button', { name: 'Other date' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Today' })).not.toBeInTheDocument()
  })

  it('offers today from a later week and leaves the keyboard on the row when it goes away', async () => {
    renderChips(addDays(today(), 7))
    await userEvent.click(await screen.findByRole('button', { name: 'Today' }))
    expect(search().get('date')).toBe(today())
    expect(screen.queryByRole('button', { name: 'Today' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Other date' })).toHaveFocus()
  })

  it('goes back to today, keeps the mode and the length, and clears the selection', async () => {
    renderChips(addDays(today(), 7), '&mode=calendar&minutes=60')
    await userEvent.click(await screen.findByRole('button', { name: 'Free 18:00, Kurt 2' }))
    expect(await screen.findByRole('region', { name: 'Your booking' })).toBeInTheDocument()
    expect(search().get('blocks')).not.toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Today' }))

    expect(search().get('date')).toBe(today())
    expect(search().get('mode')).toBe('calendar')
    expect(search().get('minutes')).toBe('60')
    expect(search().get('blocks')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Your booking' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Today' })).not.toBeInTheDocument()
  })
})
