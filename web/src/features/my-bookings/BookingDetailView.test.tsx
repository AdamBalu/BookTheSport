import { Route, Routes } from 'react-router'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { getMyOrdersGetQueryKey } from 'src/api/endpoints/my-bookings/my-bookings'
import { MY_BOOKING_ROUTE, MY_BOOKINGS_ROUTE } from 'src/app/routes'
import { freezeDate } from 'src/test/clock'
import {
  cancelHandler,
  myBooking,
  myBookingHandler,
  NOW,
  preview,
  SQUASH_K2_ID,
  SQUASH_K3_ID,
} from 'src/test/mocks/myBookings.mock'
import { failure } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { BookingDetailView } from './BookingDetailView'
import { myBookingPath } from './myBookings.queries'

import type { MyBookingDto } from 'src/api/model'

const cancelled = myBooking({ status: 'cancelled', qrToken: null, cancellation: null, fee: null })
const THE_LIST = 'The list'

// The figures of the real stack: a no-show's outstanding is its fee, read from the ledger.
const noShow = (
  settledMinor: number,
  outstandingMinor: number,
  feeOutstandingMinor = outstandingMinor,
  waivedMinor = 0,
) =>
  myBooking({
    status: 'no_show',
    qrToken: null,
    cancellation: null,
    totalMinor: 22000,
    fee: { amountMinor: 22000, outstandingMinor: feeOutstandingMinor, waivedMinor },
    payment: {
      state: settledMinor >= 22000 ? 'paid' : settledMinor > 0 ? 'partly_paid' : 'unpaid',
      payLater: true,
      settledMinor,
      outstandingMinor,
    },
  })

const renderDetail = (answers: (MyBookingDto | Response)[], cancelAnswer: MyBookingDto | Response = cancelled) => {
  const bodies: unknown[] = []
  server.use(myBookingHandler(answers), cancelHandler(bodies, cancelAnswer))
  const { queryClient } = renderWithProviders(
    <Routes>
      <Route path={MY_BOOKING_ROUTE} element={<BookingDetailView />} />
      <Route path={MY_BOOKINGS_ROUTE} element={<h1>{THE_LIST}</h1>} />
    </Routes>,
    { route: myBookingPath(SQUASH_K2_ID) },
  )
  return { user: userEvent.setup(), bodies, queryClient }
}

// Opening the sheet re-reads the booking; its confirm button waits for that answer.
const openSheet = async (user: ReturnType<typeof userEvent.setup>, confirm: RegExp | string) => {
  await user.click(await screen.findByRole('button', { name: 'Cancel booking' }))
  const sheet = screen.getByRole('dialog', { name: 'Cancel the booking?' })
  await waitFor(() => {
    expect(within(sheet).getByRole('button', { name: confirm })).toBeEnabled()
  })
  return sheet
}

describe('BookingDetailView', () => {
  freezeDate(NOW)

  it('shows the code, the player, the payment at the desk and the fee tier now (G22)', async () => {
    renderDetail([myBooking()])

    expect(await screen.findByRole('heading', { name: 'Squash · Kurt 2' })).toBeInTheDocument()
    expect(screen.getByText('Today · Fri 30/10 · 18:00–19:00')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Code for the reception' })).toBeInTheDocument()
    expect(screen.getByText('Jana Nováková')).toBeInTheDocument()
    expect(screen.getByText('none')).toBeInTheDocument()
    expect(screen.getByText(/^At the reception · CZK\s370$/)).toBeInTheDocument()
    expect(screen.getByText('Cancelling now costs 50 %. It was free until Thu 29/10 18:00.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add to calendar' })).toBeInTheDocument()
  })

  it('cancels an unpaid booking inside a tier, saying the fee becomes a debt', async () => {
    const { user, bodies, queryClient } = renderDetail([myBooking()])
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    const sheet = await openSheet(user, /^Cancel and record the CZK\s185 fee$/)
    expect(within(sheet).getByText(/^Cancelling 8 h ahead: 50 % fee =/)).toHaveTextContent(/= CZK\s185$/)
    expect(
      within(sheet).getByText(/^The CZK\s185 fee is recorded as a debt\. Online booking pauses until you pay it\.$/),
    ).toBeInTheDocument()
    expect(within(sheet).getByRole('row', { name: /less than 12 h · now/ })).toBeInTheDocument()
    expect(within(sheet).getByRole('row', { name: /24 h or more ahead free/ })).toBeInTheDocument()
    expect(within(sheet).getByRole('row', { name: /no-show 100 %/ })).toBeInTheDocument()
    expect(within(sheet).queryByText(/refund|credit/i)).not.toBeInTheDocument()

    await user.click(within(sheet).getByRole('button', { name: /^Cancel and record the CZK\s185 fee$/ }))

    expect(await screen.findByRole('heading', { name: THE_LIST })).toBeInTheDocument()
    expect(screen.getByText('The booking is cancelled.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(bodies).toEqual([{ expectedFeeMinor: 18500 }])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: getMyOrdersGetQueryKey(myBooking().orderId) })
  })

  it('sends one cancellation for a double tap on the confirm button (breaker C1)', async () => {
    const { user, bodies } = renderDetail([myBooking()])

    const sheet = await openSheet(user, /^Cancel and record the CZK\s185 fee$/)
    const confirm = within(sheet).getByRole('button', { name: /^Cancel and record the CZK\s185 fee$/ })
    fireEvent.click(confirm)
    fireEvent.click(confirm)

    expect(await screen.findByRole('heading', { name: THE_LIST })).toBeInTheDocument()
    expect(screen.getByText('The booking is cancelled.')).toBeInTheDocument()
    expect(screen.queryByText('This booking can no longer be cancelled online.')).not.toBeInTheDocument()
    expect(bodies).toEqual([{ expectedFeeMinor: 18500 }])
  })

  it('stays on the page, focus on its title, when another court of the order stays booked', async () => {
    const other = [{ id: SQUASH_K3_ID, resourceName: 'Kurt 3' }]
    const live = myBooking({ siblings: other })
    const { user } = renderDetail([live, live, { ...cancelled, siblings: other }], { ...cancelled, siblings: other })

    const sheet = await openSheet(user, /^Cancel and record the CZK\s185 fee$/)
    await user.click(within(sheet).getByRole('button', { name: /^Cancel and record the CZK\s185 fee$/ }))

    expect(await screen.findByText('The booking is cancelled.')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Squash · Kurt 2' })).toHaveFocus()
    })
    expect(screen.queryByRole('heading', { name: THE_LIST })).not.toBeInTheDocument()
    expect(screen.getByText('Cancelled')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Code for the reception' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument()
  })

  it('re-reads the booking when the sheet opens and says why it can no longer be cancelled', async () => {
    const started = myBooking({ cancellation: preview({ allowed: false, reason: 'started' }) })
    const { user, bodies } = renderDetail([myBooking(), started])

    await user.click(await screen.findByRole('button', { name: 'Cancel booking' }))

    const sheet = screen.getByRole('dialog', { name: 'Cancel the booking?' })
    expect(
      await within(sheet).findByText('The booking has started; it can no longer be cancelled online.'),
    ).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Cancel booking' })).toBeDisabled()
    expect(bodies).toEqual([])
  })

  it('refreshes the sheet with the new fee when it changed meanwhile (G26)', async () => {
    const later = myBooking({ cancellation: preview({ currentMinutes: 360, feeMinor: 27750, becomesDebt: true }) })
    const { user, bodies } = renderDetail([myBooking(), myBooking(), later], failure(409, 'FEE_CHANGED', ['27750']))

    const sheet = await openSheet(user, /^Cancel and record the CZK\s185 fee$/)
    await user.click(within(sheet).getByRole('button', { name: /^Cancel and record the CZK\s185 fee$/ }))

    expect(
      await within(sheet).findByText('The cancellation fee changed in the meantime. This is the current amount.'),
    ).toBeInTheDocument()
    expect(await within(sheet).findByRole('button', { name: /^Cancel and record the CZK\s277\.50 fee$/ })).toBeVisible()
    expect(within(sheet).getByRole('row', { name: /less than 6 h · now/ })).toBeInTheDocument()
    expect(bodies).toEqual([{ expectedFeeMinor: 18500 }])
  })

  it('cancels a free booking of an order of two courts and says the other court stays booked (G23, G43)', async () => {
    const free = myBooking({
      siblings: [{ id: SQUASH_K3_ID, resourceName: 'Kurt 3' }],
      cancellation: preview({ freeUntil: '2026-10-31T17:00:00.000Z' }),
    })
    const { user } = renderDetail([free])

    expect(await screen.findByText('Cancelling is free now, until Sat 31/10 18:00.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Booked together with Kurt 3' })).toHaveAttribute(
      'href',
      myBookingPath(SQUASH_K3_ID),
    )
    await user.click(screen.getByRole('button', { name: 'Cancel booking' }))

    const sheet = screen.getByRole('dialog', { name: 'Cancel the booking?' })
    expect(within(sheet).getByText('Cancelling 8 h ahead: no fee')).toBeInTheDocument()
    expect(within(sheet).getByText('Kurt 3 stays booked.')).toBeInTheDocument()
    expect(within(sheet).getByRole('row', { name: /24 h or more ahead · now free/ })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Cancel booking' })).toBeInTheDocument()

    await user.click(within(sheet).getByRole('button', { name: 'Keep the booking' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('offers no online cancellation of a paid booking and promises no refund (G24)', async () => {
    renderDetail([
      myBooking({
        status: 'confirmed_paid',
        payment: { state: 'paid', payLater: false, settledMinor: 37000, outstandingMinor: 0 },
        cancellation: preview({ allowed: false, reason: 'refund_unavailable', feeMinor: 18500, refundMinor: 18500 }),
      }),
    ])

    expect(
      await screen.findByText('A paid booking can only be cancelled at the reception for now.'),
    ).toBeInTheDocument()
    expect(screen.getByText(/^Paid · CZK\s370$/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Code for the reception' })).toBeInTheDocument()
  })

  it('shows a cancelled booking with its debt, without the code or actions (G25)', async () => {
    renderDetail([
      myBooking({
        status: 'cancelled',
        qrToken: null,
        cancellation: null,
        fee: { amountMinor: 15000, outstandingMinor: 15000, waivedMinor: 0 },
      }),
    ])

    expect(await screen.findByText('Cancelled')).toBeInTheDocument()
    expect(screen.getByText('Cancellation fee')).toBeInTheDocument()
    expect(screen.getByText(/^Owed CZK\s150$/)).toBeInTheDocument()
    expect(screen.getByText('Pay the fee at the reception. Until then you cannot book online.')).toBeInTheDocument()
    expect(screen.queryByText('Payment')).not.toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Code for the reception' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add to calendar' })).not.toBeInTheDocument()
  })

  it('tells why when the api refuses the cancellation', async () => {
    const { user } = renderDetail([myBooking()], failure(409, 'CANCELLATION_NOT_ALLOWED'))

    const sheet = await openSheet(user, /^Cancel and record/)
    await user.click(within(sheet).getByRole('button', { name: /^Cancel and record/ }))

    expect(await screen.findByText('This booking can no longer be cancelled online.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: THE_LIST })).not.toBeInTheDocument()
  })

  it('is no page for a booking that is not the customer’s', async () => {
    renderDetail([failure(404, 'NOT_FOUND')])

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })

  it('is no page for a malformed booking id', async () => {
    renderDetail([failure(400, 'VALIDATION_FAILED')])

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })

  it('shows the cards to bring and what is left instead of the payment while they wait (G-B8)', async () => {
    renderDetail([
      myBooking({
        benefit: {
          providerName: 'MultiSport',
          cardsDeclared: 1,
          cardsUsed: null,
          coveredMinor: 18500,
          remainderMinor: 18500,
        },
      }),
    ])

    expect(await screen.findByText('1 card, show it at the reception')).toBeInTheDocument()
    expect(screen.getByText('MultiSport')).toBeInTheDocument()
    expect(screen.getByText('To pay at the reception')).toBeInTheDocument()
    expect(screen.getByText(/^CZK\s185$/)).toBeInTheDocument()
    expect(screen.queryByText('Payment')).not.toBeInTheDocument()
    expect(screen.queryByText('Add-ons')).not.toBeInTheDocument()
    expect(screen.queryByText('Status')).not.toBeInTheDocument()
  })

  it('shows the cards used and the state after the visit, the amount only when one is left (G-B8)', async () => {
    renderDetail([
      myBooking({
        status: 'checked_in',
        qrToken: null,
        benefit: { providerName: 'MultiSport', cardsDeclared: 2, cardsUsed: 2, coveredMinor: 37000, remainderMinor: 0 },
        payment: { state: 'paid', payLater: true, settledMinor: 37000, outstandingMinor: 0 },
      }),
    ])

    expect(await screen.findByText('used 2 of 2 cards')).toBeInTheDocument()
    expect(screen.getByText('Status')).toBeInTheDocument()
    expect(screen.getByText('Checked in')).toBeInTheDocument()
    expect(screen.queryByText('To pay at the reception')).not.toBeInTheDocument()
  })

  describe('a no-show owes its fee once', () => {
    it('unpaid: the fee as debt, and no "Payment" beside it', async () => {
      renderDetail([noShow(0, 22000)])

      expect(await screen.findByText(/^Owed CZK\s220$/u)).toBeInTheDocument()
      expect(screen.queryByText('Payment')).not.toBeInTheDocument()
      expect(screen.queryByText(/^At the reception/u)).not.toBeInTheDocument()
    })

    it('partly settled: what was paid stays, what is due is only the debt', async () => {
      renderDetail([noShow(10000, 12000)])

      expect(await screen.findByText(/^Owed CZK\s120$/u)).toBeInTheDocument()
      expect(screen.getByText('Payment')).toBeInTheDocument()
      expect(screen.getByText(/^Paid · CZK\s100$/u)).toBeInTheDocument()
      expect(screen.queryByText(/^At the reception/u)).not.toBeInTheDocument()
    })

    it('paid, also when the fee came from the payment: both rows read paid, nothing due', async () => {
      renderDetail([noShow(22000, 0)])

      expect(await screen.findByText('No-show fee')).toBeInTheDocument()
      expect(screen.getAllByText(/^Paid · CZK\s220$/u)).toHaveLength(2)
      expect(screen.queryByText(/^Owed/u)).not.toBeInTheDocument()
    })

    it('with nothing outstanding and nothing paid: no "At the reception · CZK 0"', async () => {
      renderDetail([noShow(0, 0, 22000)])

      expect(await screen.findByText('No-show fee')).toBeInTheDocument()
      expect(screen.queryByText('Payment')).not.toBeInTheDocument()
      expect(screen.queryByText(/^At the reception/u)).not.toBeInTheDocument()
    })

    it('written off whole: it reads waived, never paid or owed, with nothing to pay at the reception', async () => {
      renderDetail([noShow(0, 0, 0, 22000)])

      expect(await screen.findByText(/^Waived · CZK\s220$/u)).toBeInTheDocument()
      expect(screen.queryByText(/^Paid/u)).not.toBeInTheDocument()
      expect(screen.queryByText(/^Owed/u)).not.toBeInTheDocument()
      expect(screen.queryByText('Payment')).not.toBeInTheDocument()
      expect(screen.queryByText(/^Pay the fee at the reception/u)).not.toBeInTheDocument()
    })

    it('partly written off and unpaid: only the remainder is owed', async () => {
      renderDetail([noShow(0, 15000, 15000, 7000)])

      expect(await screen.findByText(/^Owed CZK\s150$/u)).toBeInTheDocument()
      expect(screen.queryByText(/^Waived/u)).not.toBeInTheDocument()
      expect(screen.getByText('Pay the fee at the reception. Until then you cannot book online.')).toBeInTheDocument()
    })

    it('partly paid and the rest written off: the payment stays, the rest reads waived', async () => {
      renderDetail([noShow(10000, 0, 0, 12000)])

      expect(await screen.findByText(/^Waived · CZK\s120$/u)).toBeInTheDocument()
      expect(screen.getByText(/^Paid · CZK\s100$/u)).toBeInTheDocument()
      expect(screen.queryByText(/^Owed/u)).not.toBeInTheDocument()
    })

    it('a booking that took place keeps what it owes', async () => {
      renderDetail([
        myBooking({
          status: 'completed',
          qrToken: null,
          cancellation: null,
          payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 22000 },
        }),
      ])

      expect(await screen.findByText(/^At the reception · CZK\s220$/u)).toBeInTheDocument()
    })
  })

  it('a written-off cancellation fee reads waived, with nothing to pay at the reception', async () => {
    renderDetail([
      myBooking({
        status: 'cancelled',
        qrToken: null,
        cancellation: null,
        fee: { amountMinor: 15000, outstandingMinor: 0, waivedMinor: 15000 },
      }),
    ])

    expect(await screen.findByText('Cancellation fee')).toBeInTheDocument()
    expect(screen.getByText(/^Waived · CZK\s150$/u)).toBeInTheDocument()
    expect(screen.queryByText(/^Owed/u)).not.toBeInTheDocument()
    expect(screen.queryByText(/^Pay the fee at the reception/u)).not.toBeInTheDocument()
  })

  describe('what the ledger says is owed, beyond any fee', () => {
    const ended = { qrToken: null, cancellation: null, totalMinor: 30000 }
    const owes = (outstandingMinor: number) =>
      ({ state: 'unpaid', payLater: false, settledMinor: 0, outstandingMinor }) as const
    const rowOf = (label: string) => screen.getByText(label).parentElement

    it('a played booking with a charge debt: "Payment" reads what is owed, and no paid sum', async () => {
      renderDetail([myBooking({ ...ended, status: 'completed', fee: null, owedMinor: 5000, payment: owes(5000) })])
      await screen.findByText('Payment')
      expect(rowOf('Payment')).toHaveTextContent(/Owed CZK\s50/)
      expect(screen.queryByText(/^Paid/)).not.toBeInTheDocument()
    })

    it('a no-show with a charge debt and no fee keeps "Payment": what is owed is not its fee', async () => {
      renderDetail([myBooking({ ...ended, status: 'no_show', fee: null, owedMinor: 5000, payment: owes(5000) })])
      await screen.findByText('Payment')
      expect(rowOf('Payment')).toHaveTextContent(/Owed CZK\s50/)
    })

    it('a no-show with a fee and a charge debt: each row says its own', async () => {
      const fee = { amountMinor: 2000, outstandingMinor: 2000, waivedMinor: 0 }
      renderDetail([myBooking({ ...ended, status: 'no_show', fee, owedMinor: 7000, payment: owes(7000) })])
      await screen.findByText('Payment')
      expect(rowOf('Payment')).toHaveTextContent(/Owed CZK\s50/)
      expect(screen.getByText(/^Owed CZK\s20$/)).toBeInTheDocument()
    })

    it('a cancelled booking with a charge debt shows "Payment" just for it', async () => {
      renderDetail([myBooking({ ...ended, status: 'cancelled', fee: null, owedMinor: 5000, payment: owes(5000) })])
      await screen.findByText('Payment')
      expect(rowOf('Payment')).toHaveTextContent(/Owed CZK\s50/)
    })

    it('a no-show that paid: what was paid and what is owed beyond it', async () => {
      const payment = { state: 'partly_paid', payLater: false, settledMinor: 1000, outstandingMinor: 5000 } as const
      renderDetail([myBooking({ ...ended, status: 'no_show', fee: null, owedMinor: 5000, payment })])
      await screen.findByText('Payment')
      expect(rowOf('Payment')).toHaveTextContent(/Paid .*10/)
      expect(rowOf('Payment')).toHaveTextContent(/Owed CZK\s50/)
    })

    it('a debt not yet due reads as unpaid, not owed', async () => {
      renderDetail([myBooking({ ...ended, status: 'completed', fee: null, owedMinor: 0, payment: owes(5000) })])
      await screen.findByText('Payment')
      expect(screen.queryByText(/^Owed/)).not.toBeInTheDocument()
      expect(rowOf('Payment')).toHaveTextContent(/CZK\s50/)
    })

    it('a native no-show whose whole outstanding is its fee still has no "Payment"', async () => {
      renderDetail([noShow(0, 22000)])
      await screen.findByText(/^Owed CZK\s220$/)
      expect(screen.queryByText('Payment')).not.toBeInTheDocument()
    })
  })

  it('shows a no-show with its state and fee, without the cards (G-B8)', async () => {
    renderDetail([
      myBooking({
        status: 'no_show',
        qrToken: null,
        benefit: { providerName: 'MultiSport', cardsDeclared: 2, cardsUsed: 0, coveredMinor: 0, remainderMinor: 37000 },
        fee: { amountMinor: 37000, outstandingMinor: 37000, waivedMinor: 0 },
      }),
    ])

    expect(await screen.findByText('Status')).toBeInTheDocument()
    expect(screen.getAllByText('No-show')).toHaveLength(1)
    expect(screen.queryByText('MultiSport')).not.toBeInTheDocument()
    expect(screen.queryByText('Payment')).not.toBeInTheDocument()
    expect(screen.getByText(/^Owed CZK\s370$/)).toBeInTheDocument()
  })
})
