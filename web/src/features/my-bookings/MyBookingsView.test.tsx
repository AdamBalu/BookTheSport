import { Route, Routes } from 'react-router'
import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { MY_BOOKINGS_ROUTE } from 'src/app/routes'
import { freezeDate } from 'src/test/clock'
import {
  myBooking,
  myOrdersHandler,
  NOW,
  orderOf,
  pastBookings,
  soloOrder,
  SQUASH_K2_ID,
  SQUASH_K3_ID,
  summaryOf,
  upcoming,
} from 'src/test/mocks/myBookings.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { MyBookingsView } from './MyBookingsView'

import type { MyBookingDto, MyBookingSummaryDto, MyOrderSummaryDto } from 'src/api/model'

type Lists = {
  upcoming?: (MyBookingSummaryDto | MyOrderSummaryDto)[]
  past?: (MyBookingSummaryDto | MyOrderSummaryDto)[]
}

const asOrders = (items: Lists['upcoming'] = []) => items.map((item) => ('bookings' in item ? item : soloOrder(item)))

const renderList = (lists: Lists) => {
  const queries: URLSearchParams[] = []
  server.use(myOrdersHandler({ upcoming: asOrders(lists.upcoming), past: asOrders(lists.past) }, queries))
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

  it('lists the upcoming bookings with today, the window, the court and the payment', async () => {
    const { queries } = renderList({ upcoming })

    const first = await screen.findByRole('link', { name: /Today · Fri 30\/10.*Squash · Kurt 2/ })
    expect(first).toHaveAttribute('href', `${MY_BOOKINGS_ROUTE}/${SQUASH_K2_ID}`)
    expect(within(first).getByText('18:00–19:00')).toBeInTheDocument()
    expect(within(first).getByText(/^Unpaid · CZK\s370$/)).toBeInTheDocument()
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

    const line = await screen.findByText('You have no upcoming booking.')
    expect(line.parentElement?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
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

  describe('an order of two courts', () => {
    const kurt = (id: string, name: string, change: Partial<MyBookingDto> = {}) =>
      summaryOf(
        myBooking({
          id,
          resource: { ...myBooking().resource, name },
          status: 'confirmed_paid',
          payment: { state: 'paid', payLater: false, settledMinor: 37000, outstandingMinor: 0 },
          ...change,
        }),
      )
    const k2 = (change?: Partial<MyBookingDto>) => kurt(SQUASH_K2_ID, 'Kurt 2', change)
    const k3 = (change?: Partial<MyBookingDto>) => kurt(SQUASH_K3_ID, 'Kurt 3', change)
    const cancelled = { status: 'cancelled', payment: { ...myBooking().payment, outstandingMinor: 0 } } as const

    it('is one card with its courts, its total and one payment state, and opens the order', async () => {
      renderList({ upcoming: [orderOf(k2(), k3())] })

      const order = await screen.findByRole('link', { name: /Squash · Kurt 2 and Kurt 3/ })
      expect(screen.getAllByRole('link')).toHaveLength(1)
      expect(order).toHaveAttribute('href', `${MY_BOOKINGS_ROUTE}/order/${orderOf(k2()).orderId}`)
      expect(within(order).getByText('18:00–19:00')).toBeInTheDocument()
      expect(within(order).getByText(/^Total CZK\s740$/)).toBeInTheDocument()
      expect(within(order).getAllByText('Paid')).toHaveLength(1)
    })

    it('makes each court a row when their times differ', async () => {
      renderList({ upcoming: [orderOf(k2(), k3({ startMinute: 1140, endMinute: 1200 }))] })

      expect(await screen.findByText('18:00–19:00 · Kurt 2')).toBeInTheDocument()
      expect(screen.getByText('19:00–20:00 · Kurt 3')).toBeInTheDocument()
    })

    it('counts a cancelled court, keeps the other state, and marks that court on its own row', async () => {
      renderList({ upcoming: [orderOf(k2(cancelled), k3())] })

      expect(await screen.findByText('1 of 2 cancelled')).toBeInTheDocument()
      expect(screen.getByText('Paid')).toBeInTheDocument()
      expect(screen.getByText('18:00–19:00 · Kurt 2')).toBeInTheDocument()
      expect(screen.getByText('Cancelled')).toBeInTheDocument()
      expect(screen.getByText(/^Total CZK\s370$/)).toBeInTheDocument()
    })

    it('reads plainly once every court is cancelled, with no total and no payment state', async () => {
      renderList({ past: [orderOf(k2(cancelled), k3(cancelled))] })
      await userEvent.setup().click(await screen.findByRole('radio', { name: 'Past' }))

      expect(await screen.findByText('Cancelled')).toBeInTheDocument()
      expect(screen.queryByText(/of 2 cancelled/)).not.toBeInTheDocument()
      expect(screen.queryByText(/^Total/)).not.toBeInTheDocument()
      expect(screen.queryByText('Paid')).not.toBeInTheDocument()
    })

    it('counts a played court in an order still under upcoming', async () => {
      renderList({ upcoming: [orderOf(k2({ status: 'completed', endsAt: '2026-10-30T08:00:00.000Z' }), k3())] })

      expect(await screen.findByText('1 of 2 played')).toBeInTheDocument()
      expect(screen.getByText('Played')).toBeInTheDocument()
    })
  })
})
