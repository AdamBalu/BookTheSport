import { Route, Routes } from 'react-router'
import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { MY_BOOKINGS_ROUTE } from 'src/app/routes'
import { freezeDate } from 'src/test/clock'
import {
  myBooking,
  myBookingsHandler,
  NOW,
  pastBookings,
  SQUASH_K2_ID,
  SQUASH_K3_ID,
  summaryOf,
  upcoming,
} from 'src/test/mocks/myBookings.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { MyBookingsView } from './MyBookingsView'

import type { MyBookingSummaryDto } from 'src/api/model'

const renderList = (bookings: { upcoming?: MyBookingSummaryDto[]; past?: MyBookingSummaryDto[] }) => {
  const queries: URLSearchParams[] = []
  server.use(myBookingsHandler(bookings, queries))
  renderWithProviders(
    <Routes>
      <Route path={MY_BOOKINGS_ROUTE} element={<MyBookingsView />} />
    </Routes>,
    { route: MY_BOOKINGS_ROUTE },
  )
  return { user: userEvent.setup(), queries }
}

const card = (name: RegExp) => screen.getByRole('link', { name })

describe('MyBookingsView', () => {
  freezeDate(NOW)

  it('lists the upcoming bookings with today, the window, the court, its order’s other court and the payment', async () => {
    const { queries } = renderList({ upcoming })

    expect(await screen.findByRole('status', { name: 'Loading bookings…' })).toBeInTheDocument()
    const first = await screen.findByRole('link', { name: /Today · Fri 30\/10.*Squash · Kurt 2.*with Kurt 3/ })
    expect(first).toHaveAttribute('href', `${MY_BOOKINGS_ROUTE}/${SQUASH_K2_ID}`)
    expect(within(first).getByText('18:00–19:00')).toBeInTheDocument()
    expect(within(first).getByText(/^Unpaid · CZK\s370$/)).toBeInTheDocument()
    expect(card(/Squash · Kurt 3.*with Kurt 2/)).toBeInTheDocument()
    expect(within(card(/Badminton · Kurt 1/)).getByText(/^Unpaid · CZK\s320$/)).toBeInTheDocument()
    expect(within(card(/Tue 03\/11/)).getByText('Paid')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Upcoming' })).toHaveAttribute('aria-checked', 'true')
    expect(queries[0]?.get('scope')).toBe('upcoming')
    expect(queries[0]?.get('pageSize')).toBe('20')
  })

  it('shows the past statuses, the storno and the debt a fee left (G20)', async () => {
    const { user } = renderList({ upcoming, past: pastBookings })

    await user.click(await screen.findByRole('radio', { name: 'Past' }))

    expect(await screen.findByText('Played')).toBeInTheDocument()
    const cancelled = card(/Tue 27\/10/)
    expect(within(cancelled).getByText(/^Cancelled · fee CZK\s150$/)).toBeInTheDocument()
    expect(within(cancelled).getByText(/^Owed CZK\s150$/)).toBeInTheDocument()
    expect(within(card(/Mon 26\/10/)).getByText('No-show')).toBeInTheDocument()
    expect(within(card(/Sun 25\/10/)).getByText('Cancelled')).toBeInTheDocument()
    expect(within(card(/Sun 25\/10/)).queryByText(/^with/)).not.toBeInTheDocument()
    expect(within(card(/Sat 24\/10/)).getByText('Expired')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  })

  it('asks for the rest of a partly paid booking at the desk', async () => {
    renderList({
      upcoming: [
        summaryOf(
          myBooking({
            payment: { state: 'partly_paid', payLater: true, settledMinor: 17000, outstandingMinor: 20000 },
          }),
        ),
      ],
    })

    expect(await screen.findByText(/^At the reception · CZK\s200$/)).toBeInTheDocument()
    expect(screen.queryByText(/^Unpaid/)).not.toBeInTheDocument()
  })

  it('says when there is nothing upcoming, with the way to book, and nothing past (G19)', async () => {
    const { user } = renderList({ upcoming: [], past: [] })

    expect(await screen.findByText('You have no upcoming booking.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Book' })).toHaveAttribute('href', '/book')

    await user.click(screen.getByRole('radio', { name: 'Past' }))
    expect(await screen.findByText('You have no past booking yet.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Book' })).not.toBeInTheDocument()
  })

  it('loads the next page of 20 on "Load more"', async () => {
    const many = Array.from({ length: 21 }, (_, index) =>
      summaryOf(myBooking({ id: `b00c0000-0000-4000-8000-${String(index).padStart(12, '0')}` })),
    )
    const { user, queries } = renderList({ upcoming: many })

    await user.click(await screen.findByRole('button', { name: 'Load more' }))

    expect(await screen.findAllByRole('link', { name: /Squash · Kurt 2/ })).toHaveLength(21)
    expect(queries.at(-1)?.get('pageNumber')).toBe('1')
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  })

  it('shows the cards to bring on a pending booking and what was used on a past one (G-B8)', async () => {
    const pending = { providerName: 'MultiSport', cardsUsed: null }
    const { user } = renderList({
      upcoming: [
        summaryOf(myBooking({ benefit: { ...pending, cardsDeclared: 2, coveredMinor: 37000, remainderMinor: 0 } })),
        summaryOf(
          myBooking({
            id: SQUASH_K3_ID,
            benefit: { ...pending, cardsDeclared: 1, coveredMinor: 18500, remainderMinor: 18500 },
          }),
        ),
      ],
      past: [
        summaryOf(
          myBooking({
            status: 'checked_in',
            benefit: { ...pending, cardsDeclared: 2, cardsUsed: 1, coveredMinor: 18500, remainderMinor: 18500 },
            payment: { state: 'partly_paid', payLater: true, settledMinor: 18500, outstandingMinor: 18500 },
          }),
        ),
      ],
    })

    expect(await screen.findByText('MultiSport · 2 cards')).toBeInTheDocument()
    expect(screen.getByText('MultiSport · 1 card')).toBeInTheDocument()
    expect(screen.getByText(/^To pay CZK\s185$/)).toBeInTheDocument()
    expect(screen.queryByText(/^Unpaid/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Past' }))

    expect(await screen.findByText('Used 1 of 2 MultiSport cards')).toBeInTheDocument()
    expect(screen.getByText('Checked in')).toBeInTheDocument()
    expect(screen.getByText(/^Unpaid · CZK\s185$/)).toBeInTheDocument()
  })
})
