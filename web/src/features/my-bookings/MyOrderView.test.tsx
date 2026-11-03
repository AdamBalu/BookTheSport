import { Route, Routes } from 'react-router'
import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { MY_BOOKINGS_ROUTE, MY_ORDER_ROUTE } from 'src/app/routes'
import { freezeDate } from 'src/test/clock'
import {
  cancelHandler,
  myBooking,
  myOrderHandler,
  NOW,
  preview,
  SQUASH_K2_ID,
  SQUASH_K3_ID,
} from 'src/test/mocks/myBookings.mock'
import { failure } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { myOrderPath } from './myBookings.queries'
import { MyOrderView } from './MyOrderView'

import type { MyBookingDto, MyOrderDto } from 'src/api/model'

const k2 = (change: Partial<MyBookingDto> = {}) =>
  myBooking({ cancellation: preview(), siblings: [{ id: SQUASH_K3_ID, resourceName: 'Kurt 3' }], ...change })
const k3 = (change: Partial<MyBookingDto> = {}) =>
  myBooking({
    id: SQUASH_K3_ID,
    resource: { ...myBooking().resource, name: 'Kurt 3' },
    qrToken: 'qr-squash-k3',
    cancellation: preview(),
    siblings: [{ id: SQUASH_K2_ID, resourceName: 'Kurt 2' }],
    ...change,
  })
const orderOf = (bookings: MyBookingDto[], totalMinor: number): MyOrderDto => ({
  orderId: myBooking().orderId,
  bookings,
  totalMinor,
  payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: totalMinor },
  benefit: null,
  emailQueued: true,
})
const ENDED = { status: 'cancelled' as const, qrToken: null, cancellation: null, siblings: [] }
const cancelledK2 = k2({ ...ENDED, siblings: [{ id: SQUASH_K3_ID, resourceName: 'Kurt 3' }] })
const fee = (amountMinor: number, outstandingMinor = 0, waivedMinor = 0) => ({
  amountMinor,
  outstandingMinor,
  waivedMinor,
})
const THE_LIST = 'The list'

const expectOneCard = () => {
  expect(screen.getAllByText('Cancelled')).toHaveLength(1)
  expect(screen.queryByRole('region')).not.toBeInTheDocument()
  expect(screen.queryByRole('img', { name: 'Code for the reception' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
}

const renderOrder = (answers: MyOrderDto[]) => {
  server.use(myOrderHandler(answers))
  renderWithProviders(
    <Routes>
      <Route path={MY_ORDER_ROUTE} element={<MyOrderView />} />
      <Route path={MY_BOOKINGS_ROUTE} element={<h1>{THE_LIST}</h1>} />
    </Routes>,
    { route: myOrderPath(myBooking().orderId) },
  )
  return userEvent.setup()
}

describe('MyOrderView', () => {
  freezeDate(NOW)

  describe('with a debt the ledger holds beyond any fee', () => {
    const OVER = { endsAt: '2020-01-01T10:00:00.000Z', qrToken: null, cancellation: null, siblings: [] }
    const owes = (outstandingMinor: number) =>
      ({ state: 'unpaid', payLater: false, settledMinor: 0, outstandingMinor }) as const

    it('a played court names it in its own section, and the order adds no second figure', async () => {
      const clear = { state: 'paid', payLater: false, settledMinor: 0, outstandingMinor: 0 } as const
      const owing = k2({
        ...OVER,
        status: 'completed',
        totalMinor: 30000,
        fee: null,
        owedMinor: 5000,
        payment: owes(5000),
      })
      const played = k3({ ...OVER, status: 'completed', totalMinor: 30000, fee: null, payment: clear })
      renderOrder([{ ...orderOf([owing, played], 60000), payment: owes(5000) }])

      const court = await screen.findByRole('region', { name: 'Kurt 2' })
      expect(within(court).getByText(/^Owed CZK\s50$/u)).toBeInTheDocument()
      expect(screen.getAllByText(/^Owed/u)).toHaveLength(1)
      expect(screen.queryByText(/^Unpaid/u)).not.toBeInTheDocument()
    })

    it('every court cancelled: the one card has a "Payment" row for what no fee names', async () => {
      const owing = (court: typeof k2) => court({ ...ENDED, fee: null, owedMinor: 5000, payment: owes(5000) })
      renderOrder([{ ...orderOf([owing(k2), owing(k3)], 0), payment: { ...owes(0), state: 'paid' } }])

      expect(await screen.findByText(/^Owed CZK\s100$/u)).toBeInTheDocument()
      expect(screen.getByText('Payment')).toBeInTheDocument()
      expect(screen.queryByText('Cancellation fee')).not.toBeInTheDocument()
    })
  })

  describe('with a no-show court, whose ledger figure is its fee', () => {
    const OVER = { endsAt: '2020-01-01T10:00:00.000Z', qrToken: null, cancellation: null, siblings: [] }
    const unpaid = (outstandingMinor: number) =>
      ({ state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor }) as const
    const noShowK3 = k3({
      ...OVER,
      status: 'no_show',
      totalMinor: 22000,
      fee: { amountMinor: 22000, outstandingMinor: 22000, waivedMinor: 0 },
      payment: unpaid(22000),
    })
    const orderWith = (first: MyBookingDto, payment: MyOrderDto['payment']) => ({
      ...orderOf([first, noShowK3], 44000),
      payment,
    })

    it('the other court played and paid: "Payment" reads no second sum, the fee is owed once', async () => {
      const paid = { state: 'paid', payLater: true, settledMinor: 22000, outstandingMinor: 0 } as const
      const played = k2({ ...OVER, status: 'completed', totalMinor: 22000, payment: paid })
      renderOrder([orderWith(played, { ...paid, state: 'partly_paid', outstandingMinor: 22000 })])

      const court = await screen.findByRole('region', { name: 'Kurt 3' })
      expect(within(court).getByText(/^Owed CZK\s220$/u)).toBeInTheDocument()
      expect(within(court).queryByText('Payment')).not.toBeInTheDocument()
      expect(screen.queryByText(/^At the reception/u)).not.toBeInTheDocument()
      expect(screen.getAllByText('Payment')).toHaveLength(1)
      expect(within(screen.getByRole('region', { name: 'Kurt 2' })).getByText('Payment')).toBeInTheDocument()
      expect(screen.getAllByText(/^Owed/u)).toHaveLength(1)
    })

    it('written off with nothing ever paid: each court reads waived, and the order claims no payment', async () => {
      const clear = { state: 'paid', payLater: true, settledMinor: 0, outstandingMinor: 0 } as const
      const waived = (court: typeof k2) =>
        court({
          ...OVER,
          status: 'no_show',
          totalMinor: 22000,
          fee: { amountMinor: 22000, outstandingMinor: 0, waivedMinor: 22000 },
          payment: clear,
        })
      renderOrder([{ ...orderOf([waived(k2), waived(k3)], 44000), payment: clear }])

      const court = await screen.findByRole('region', { name: 'Kurt 3' })
      expect(within(court).getByText(/^Waived · CZK\s220$/u)).toBeInTheDocument()
      expect(screen.queryByText(/^Paid/u)).not.toBeInTheDocument()
      expect(screen.queryByText(/^Owed/u)).not.toBeInTheDocument()
      expect(screen.queryByText('Payment')).not.toBeInTheDocument()
      expect(screen.queryByText(/^Pay the fee at the reception/u)).not.toBeInTheDocument()
    })

    it('the other court unpaid: "Payment" reads what that court owes, not the fee too', async () => {
      // Not due yet: the order's one due time is its last end.
      const played = k2({ ...OVER, status: 'completed', totalMinor: 22000, payment: unpaid(22000) })
      renderOrder([orderWith(played, unpaid(44000))])

      await screen.findByRole('region', { name: 'Kurt 3' })
      expect(screen.getByText(/^Unpaid · CZK\s220$/u)).toBeInTheDocument()
      expect(screen.queryByText(/^Unpaid · CZK\s440$/u)).not.toBeInTheDocument()
      expect(screen.getAllByText(/^Owed/u)).toHaveLength(1)
    })
  })

  it('shows the order once and every court with its own code and cancel', async () => {
    renderOrder([orderOf([k2(), k3()], 74000)])

    expect(await screen.findByRole('heading', { name: 'Squash · Kurt 2 and Kurt 3' })).toBeInTheDocument()
    expect(screen.getByText(/^CZK\s740$/)).toBeInTheDocument()
    for (const name of ['Kurt 2', 'Kurt 3']) {
      const court = screen.getByRole('region', { name })
      expect(within(court).getByRole('img', { name: 'Code for the reception' })).toBeInTheDocument()
      expect(within(court).getByRole('button', { name: 'Cancel booking' })).toBeInTheDocument()
      expect(within(court).queryByText(/Booked together with/)).not.toBeInTheDocument()
    }
    expect(screen.getAllByRole('button', { name: 'Add to calendar' })).toHaveLength(1)
  })

  it('keeps a cancelled court on the page as cancelled, without a code or a cancel, and counts it', async () => {
    renderOrder([orderOf([cancelledK2, k3({ siblings: [] })], 37000)])

    const court = await screen.findByRole('region', { name: 'Kurt 2' })
    expect(within(court).getByText('Cancelled')).toBeInTheDocument()
    expect(within(court).queryByRole('img', { name: 'Code for the reception' })).not.toBeInTheDocument()
    expect(within(court).queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument()
    expect(screen.getByText('1 of 2 cancelled')).toBeInTheDocument()
    expect(
      within(screen.getByRole('region', { name: 'Kurt 3' })).getByRole('button', { name: 'Cancel booking' }),
    ).toBeInTheDocument()
  })

  it('cancels one court and reads the order again', async () => {
    const bodies: unknown[] = []
    const user = renderOrder([
      orderOf([k2(), k3()], 74000),
      orderOf([k2(), k3()], 74000),
      orderOf([cancelledK2, k3({ siblings: [] })], 37000),
    ])
    server.use(cancelHandler(bodies, cancelledK2))

    const court = await screen.findByRole('region', { name: 'Kurt 2' })
    await user.click(within(court).getByRole('button', { name: 'Cancel booking' }))
    const sheet = await screen.findByRole('dialog')
    await waitFor(() => {
      expect(within(sheet).getByRole('button', { name: 'Cancel booking' })).toBeEnabled()
    })
    await user.click(within(sheet).getByRole('button', { name: 'Cancel booking' }))

    expect(await screen.findByText('1 of 2 cancelled')).toBeInTheDocument()
    expect(bodies).toEqual([{ expectedFeeMinor: 0 }])
    expect(screen.getByText('The booking is cancelled.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: THE_LIST })).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Kurt 3' })).toBeInTheDocument()
  })

  describe('cancelling the last live court', () => {
    const lastCourt = () => [orderOf([cancelledK2, k3({ siblings: [] })], 37000)]
    const confirm = async (user: ReturnType<typeof userEvent.setup>) => {
      const court = await screen.findByRole('region', { name: 'Kurt 3' })
      await user.click(within(court).getByRole('button', { name: 'Cancel booking' }))
      const sheet = await screen.findByRole('dialog')
      await waitFor(() => {
        expect(within(sheet).getByRole('button', { name: 'Cancel booking' })).toBeEnabled()
      })
      await user.click(within(sheet).getByRole('button', { name: 'Cancel booking' }))
    }

    it('returns to the list with the confirmation', async () => {
      const bodies: unknown[] = []
      const user = renderOrder(lastCourt())
      server.use(cancelHandler(bodies, k3(ENDED)))

      await confirm(user)

      expect(await screen.findByRole('heading', { name: THE_LIST })).toBeInTheDocument()
      expect(screen.getByText('The booking is cancelled.')).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(bodies).toEqual([{ expectedFeeMinor: 0 }])
    })

    it('stays on the order when the cancel fails', async () => {
      const user = renderOrder(lastCourt())
      server.use(cancelHandler([], failure(409, 'CANCELLATION_NOT_ALLOWED')))

      await confirm(user)

      expect(await screen.findByText('This booking can no longer be cancelled online.')).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: THE_LIST })).not.toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Kurt 3' })).toBeInTheDocument()
    })
  })

  describe('with every court cancelled: one card', () => {
    const k3Ended = (change: Partial<MyBookingDto> = {}) => k3({ ...ENDED, ...change })
    const k2Ended = (change: Partial<MyBookingDto> = {}) => k2({ ...ENDED, ...change })

    it('the same fees: the courts and the time once, the fee as one total, the player once', async () => {
      renderOrder([orderOf([k2Ended({ fee: fee(11000) }), k3Ended({ fee: fee(11000) })], 0)])

      expect(await screen.findByRole('heading', { name: 'Squash · Kurt 2 and Kurt 3' })).toBeInTheDocument()
      expectOneCard()
      expect(screen.getAllByText('Today · Fri 30/10 · 18:00–19:00')).toHaveLength(1)
      expect(screen.getAllByText('Cancellation fee')).toHaveLength(1)
      expect(screen.getByText(/^Paid · CZK\s220$/u)).toBeInTheDocument()
      expect(screen.queryByText(/^Paid · CZK\s110$/u)).not.toBeInTheDocument()
      expect(screen.getAllByText('Jana Nováková')).toHaveLength(1)
      expect(screen.queryByText('Payment')).not.toBeInTheDocument()
    })

    it('fees that differ: each status with its own sum, and the note on the debt once', async () => {
      const third = k3Ended({ id: 'b00c0000-0000-4000-8000-000000000003', fee: fee(5000, 5000) })
      renderOrder([orderOf([k2Ended({ fee: fee(11000) }), k3Ended({ fee: fee(11000, 11000) }), third], 0)])

      await screen.findByText('Cancellation fee')
      expectOneCard()
      expect(screen.getByText(/^Paid · CZK\s110$/u)).toBeInTheDocument()
      expect(screen.getByText(/^Owed CZK\s160$/u)).toBeInTheDocument()
      expect(screen.getAllByText('Pay the fee at the reception. Until then you cannot book online.')).toHaveLength(1)
    })

    it('a written-off fee is no payment', async () => {
      renderOrder([orderOf([k2Ended({ fee: fee(11000, 0, 11000) }), k3Ended({ fee: fee(11000) })], 0)])

      await screen.findByText('Cancellation fee')
      expect(screen.getByText(/^Waived · CZK\s110$/u)).toBeInTheDocument()
      expect(screen.getByText(/^Paid · CZK\s110$/u)).toBeInTheDocument()
      expect(screen.queryByText(/^Paid · CZK\s220$/u)).not.toBeInTheDocument()
      expect(screen.queryByText('Pay the fee at the reception. Until then you cannot book online.')).toBeNull()
    })

    it('no fee: no fee row', async () => {
      renderOrder([orderOf([k2Ended(), k3Ended({ fee: fee(0) })], 0)])

      await screen.findByText('Player')
      expectOneCard()
      expect(screen.queryByText('Cancellation fee')).not.toBeInTheDocument()
    })

    it('a single court reads the same', async () => {
      renderOrder([orderOf([k2Ended({ fee: fee(11000, 11000) })], 0)])

      expect(await screen.findByRole('heading', { name: 'Squash · Kurt 2' })).toBeInTheDocument()
      expectOneCard()
      expect(screen.getByText(/^Owed CZK\s110$/u)).toBeInTheDocument()
    })

    it('different players and times: each player once, each court with its time', async () => {
      const eva = [{ firstName: 'Eva', lastName: 'Svobodová' }]
      const later = { startMinute: 1140, endMinute: 1200 }
      renderOrder([orderOf([k2Ended(), k3Ended({ participants: eva, ...later })], 0)])

      await screen.findByText('Player')
      expectOneCard()
      expect(screen.getByText('Jana Nováková, Eva Svobodová')).toBeInTheDocument()
      expect(screen.getByText('Kurt 2')).toBeInTheDocument()
      expect(screen.getByText('18:00–19:00')).toBeInTheDocument()
      expect(screen.getByText('19:00–20:00')).toBeInTheDocument()
    })

    it('keeps what a pass and a voucher still hold, summed', async () => {
      const pass = (uses: number) => ({ passName: 'Mix 8', uses, coveredMinor: 0 })
      renderOrder([
        orderOf(
          [k2Ended({ passUse: pass(1), voucherMinor: 10000 }), k3Ended({ passUse: pass(2), voucherMinor: 5000 })],
          0,
        ),
      ])

      expect(await screen.findByText('3 uses')).toBeInTheDocument()
      expect(screen.getByText(/^CZK\s150$/u)).toBeInTheDocument()
    })
  })

  it('an order with one court cancelled keeps a section per court', async () => {
    renderOrder([orderOf([k2({ ...ENDED, fee: fee(11000) }), k3({ siblings: [] })], 37000)])

    const court = await screen.findByRole('region', { name: 'Kurt 2' })
    expect(within(court).getByText('Cancellation fee')).toBeInTheDocument()
    expect(within(court).getByText(/^Paid · CZK\s110$/u)).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Kurt 3' })).toBeInTheDocument()
    expect(screen.getAllByText('Jana Nováková')).toHaveLength(2)
  })

  it('offers one online payment for the whole order', async () => {
    server.use(
      http.get('http://localhost/api/me/wallet', () => HttpResponse.json({ topUp: { online: true } }, { status: 200 })),
    )
    renderOrder([orderOf([k2({ orderPayableMinor: 74000 }), k3({ orderPayableMinor: 74000 })], 74000)])

    expect(await screen.findByRole('button', { name: /^Pay online.*740/ })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Pay online/ })).toHaveLength(1)
  })

  it('answers a made-up order as not found', async () => {
    server.use(myOrderHandler([]))
    server.use(
      http.get('http://localhost/api/me/orders/:orderId', () =>
        HttpResponse.json({ code: 'NOT_FOUND' }, { status: 404 }),
      ),
    )
    renderWithProviders(
      <Routes>
        <Route path={MY_ORDER_ROUTE} element={<MyOrderView />} />
      </Routes>,
      { route: myOrderPath(myBooking().orderId) },
    )

    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })
})
