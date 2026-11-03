import { Route, Routes } from 'react-router'
import { http, HttpResponse } from 'msw'
import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { myBooking, preview } from 'src/test/mocks/myBookings.mock'
import { GATEWAY_URL, PAYMENT_ID, walletHandler } from 'src/test/mocks/payments.mock'
import { isAuthorized, unauthorized } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { leavePage } from 'src/utils/leavePage'
import { formatMoney } from 'src/utils/money'

import { BookingDetailView } from './BookingDetailView'
import { myBookingPath } from './myBookings.queries'

import type { MyBookingDto } from 'src/api/model'

vi.mock('src/utils/leavePage', () => ({ leavePage: vi.fn() }))

const API = 'http://localhost/api'
const raw = (minor: number) => formatMoney(minor, 'CZK', 'en')
const plain = (minor: number) => raw(minor).replace(/\s/g, ' ')
const paid = { state: 'paid', payLater: false, settledMinor: 37000, outstandingMinor: 0 } as const
const unpaid = { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 37000 } as const
const noSplit = { gatewayMinor: 0, cashMinor: 0, terminalMinor: 0, voucherMinor: 0, creditMinor: 0, importedMinor: 0 }
const FUTURE = { startsAt: '2099-01-01T09:00:00.000Z', endsAt: '2099-01-01T10:00:00.000Z', date: '2099-01-01' }

const renderDetail = (booking: MyBookingDto, online = true) => {
  server.use(
    http.get(`${API}/me/bookings/:bookingId`, ({ request }) =>
      isAuthorized(request) ? HttpResponse.json(booking) : unauthorized(),
    ),
    walletHandler(online),
  )
  renderWithProviders(
    <Routes>
      <Route path="/me/bookings/:bookingId" element={<BookingDetailView />} />
    </Routes>,
    { route: myBookingPath(booking.id).replace(/^.*\/([^/]+)$/, '/me/bookings/$1') },
  )
  return userEvent.setup()
}

const openSheet = async (booking: MyBookingDto) => {
  const user = renderDetail({ ...booking, ...FUTURE, qrToken: 'qr' })
  await user.click(await screen.findByRole('button', { name: 'Cancel booking' }))
  return user
}

describe('the booking detail, paid by a pass or a voucher (G-V11)', () => {
  it('shows the pass and the voucher as lines of their own, with no "Payment" over them', async () => {
    renderDetail(
      myBooking({
        passUse: { passName: 'Mix 8', uses: 2, coveredMinor: 37000 },
        voucherMinor: 20000,
        status: 'confirmed_paid',
        payment: paid,
      }),
    )

    expect(await screen.findByText('Mix 8 pass')).toBeInTheDocument()
    expect(screen.getByText('2 uses')).toBeInTheDocument()
    expect(screen.getByText('Voucher')).toBeInTheDocument()
    expect(screen.getByText(plain(20000))).toBeInTheDocument()
    expect(screen.queryByText('Payment')).not.toBeInTheDocument()
  })

  it('keeps "Payment" for what else was paid, and what is still due', async () => {
    renderDetail(
      myBooking({
        voucherMinor: 20000,
        gatewayMinor: 10000,
        payment: { state: 'partly_paid', payLater: true, settledMinor: 30000, outstandingMinor: 7000 },
      }),
    )

    expect(await screen.findByText('Payment')).toBeInTheDocument()
    expect(screen.getByText(`Paid online · ${plain(10000)}`)).toBeInTheDocument()
    expect(screen.queryByText(`Paid with credit · ${plain(0)}`)).not.toBeInTheDocument()
  })
})

describe('the customer’s cancel, with a pass or a voucher (G-V11)', () => {
  it('no fee: the uses come back', async () => {
    await openSheet(
      myBooking({
        passUse: { passName: 'Mix 8', uses: 1, coveredMinor: 37000 },
        status: 'confirmed_paid',
        payment: paid,
        cancellation: preview({ passUsesReturned: 1 }),
      }),
    )

    expect(await screen.findByText('The pass uses (1) come back.')).toBeInTheDocument()
    expect(screen.queryByText(/do not come back/)).not.toBeInTheDocument()
  })

  it('a fee: said before confirming that the uses stay', async () => {
    await openSheet(
      myBooking({
        passUse: { passName: 'Mix 8', uses: 2, coveredMinor: 37000 },
        status: 'confirmed_paid',
        payment: paid,
        cancellation: preview({ feeMinor: 18500, passUsesKept: 2 }),
      }),
    )

    expect(await screen.findByText('The pass uses (2) do not come back.')).toBeInTheDocument()
    expect(screen.queryByText(/come back\.$/)).toHaveTextContent('do not come back')
  })

  it('a pass and a paid add-on: the other money has its line', async () => {
    renderDetail(
      myBooking({
        passUse: { passName: 'Mix 8', uses: 1, coveredMinor: 37000 },
        status: 'confirmed_paid',
        payment: { ...paid, settledMinor: 42000 },
      }),
    )

    expect(await screen.findByText('Mix 8 pass')).toBeInTheDocument()
    expect(screen.getByText('Payment')).toBeInTheDocument()
    expect(screen.getByText(new RegExp(plain(5000).replace(/\s/g, '\\s')))).toBeInTheDocument()
  })

  it('voucher and card, back to the original method: a line per tender', async () => {
    await openSheet(
      myBooking({
        voucherMinor: 20000,
        gatewayMinor: 17000,
        status: 'confirmed_paid',
        payment: paid,
        cancellation: preview({
          refundMinor: 37000,
          refundTarget: 'original_method',
          refundSplit: { ...noSplit, gatewayMinor: 17000, voucherMinor: 20000, creditMinor: 0 },
        }),
      }),
    )

    expect(await screen.findByText(`${plain(17000)} to the card through Comgate`)).toBeInTheDocument()
    expect(screen.getByText(`${plain(20000)} goes back on the voucher.`)).toBeInTheDocument()
  })

  it('a centre refunding to credit: the card’s share reads credit, the voucher’s stays the voucher’s', async () => {
    await openSheet(
      myBooking({
        voucherMinor: 20000,
        gatewayMinor: 17000,
        status: 'confirmed_paid',
        payment: paid,
        cancellation: preview({
          refundMinor: 37000,
          refundTarget: 'credit',
          refundSplit: { ...noSplit, gatewayMinor: 17000, voucherMinor: 20000, creditMinor: 0 },
        }),
      }),
    )

    expect(await screen.findByText(`${plain(17000)} to your credit`)).toBeInTheDocument()
    expect(screen.getByText(`${plain(20000)} goes back on the voucher.`)).toBeInTheDocument()
    expect(screen.queryByText(/through Comgate/)).not.toBeInTheDocument()
  })

  it('a voucher past its date: the split names the credit', async () => {
    await openSheet(
      myBooking({
        voucherMinor: 20000,
        status: 'confirmed_paid',
        payment: paid,
        cancellation: preview({
          refundMinor: 20000,
          refundTarget: 'original_method',
          refundSplit: { ...noSplit, creditMinor: 20000 },
        }),
      }),
    )

    expect(await screen.findByText(`${plain(20000)} to your credit`)).toBeInTheDocument()
  })

  it('money paid in the old system: one line says why it goes to credit (G-M6)', async () => {
    await openSheet(
      myBooking({
        status: 'confirmed_paid',
        payment: paid,
        cancellation: preview({
          refundMinor: 148000,
          refundTarget: 'original_method',
          refundSplit: { ...noSplit, creditMinor: 148000, importedMinor: 148000 },
        }),
      }),
    )

    expect(
      await screen.findByText(`${plain(148000)} was paid in the old system, so it goes back to credit.`),
    ).toBeInTheDocument()
    expect(screen.queryByText(/to your credit/)).not.toBeInTheDocument()
  })

  it('paid partly by card, partly in the old system: the card part, the credit part and why, every part', async () => {
    await openSheet(
      myBooking({
        status: 'confirmed_paid',
        payment: paid,
        cancellation: preview({
          refundMinor: 30000,
          refundTarget: 'original_method',
          refundSplit: { ...noSplit, gatewayMinor: 20000, creditMinor: 10000, importedMinor: 10000 },
        }),
      }),
    )

    expect(await screen.findByText(`${plain(20000)} to the card through Comgate`)).toBeInTheDocument()
    expect(screen.getByText(`${plain(10000)} to your credit`)).toBeInTheDocument()
    expect(
      screen.getByText(`${plain(10000)} was paid in the old system, so it goes back to credit.`),
    ).toBeInTheDocument()
  })

  it('the same where the centre refunds to credit: the card part goes to credit too, in one line', async () => {
    await openSheet(
      myBooking({
        status: 'confirmed_paid',
        payment: paid,
        cancellation: preview({
          refundMinor: 30000,
          refundTarget: 'credit',
          refundSplit: { ...noSplit, gatewayMinor: 20000, creditMinor: 10000, importedMinor: 10000 },
        }),
      }),
    )

    expect(await screen.findByText(`${plain(30000)} to your credit`)).toBeInTheDocument()
    expect(screen.queryByText(/through Comgate/)).not.toBeInTheDocument()
    expect(
      screen.getByText(`${plain(10000)} was paid in the old system, so it goes back to credit.`),
    ).toBeInTheDocument()
  })

  it('credit that did not come from the old system has no such line', async () => {
    await openSheet(
      myBooking({
        status: 'confirmed_paid',
        payment: paid,
        cancellation: preview({ refundMinor: 20000, refundSplit: { ...noSplit, creditMinor: 20000 } }),
      }),
    )

    await screen.findByRole('button', { name: 'Keep the booking' })
    expect(screen.queryByText(/old system/)).not.toBeInTheDocument()
  })

  it('a booking with neither reads as before', async () => {
    await openSheet(
      myBooking({ status: 'confirmed_paid', payment: paid, cancellation: preview({ refundMinor: 37000 }) }),
    )

    await screen.findByRole('button', { name: 'Keep the booking' })
    expect(screen.queryByText(/to your credit|come back/)).not.toBeInTheDocument()
  })
})

describe('"Pay online" on one court of several', () => {
  const twoCourts = myBooking({
    ...FUTURE,
    qrToken: 'qr',
    payment: unpaid,
    orderPayableMinor: 74000,
    siblings: [{ id: 'b0000000-0000-4000-8000-000000000009', resourceName: 'Kurt 3' }],
  })

  beforeEach(() => {
    vi.mocked(leavePage).mockClear()
  })

  it('states the sum the api charges, says it is the whole order, and charges the order', async () => {
    const orders: string[] = []
    server.use(
      http.post(`${API}/me/orders/:orderId/payments`, ({ params, request }) => {
        if (!isAuthorized(request)) return unauthorized()
        orders.push(String(params.orderId))
        return HttpResponse.json(
          { paymentId: PAYMENT_ID, redirectUrl: GATEWAY_URL, holdExpiresAt: null },
          { status: 201 },
        )
      }),
    )
    const user = renderDetail(twoCourts)

    const pay = await screen.findByRole('button', { name: `Pay online ${raw(74000)}` })
    expect(screen.getByText('This pays the whole order, Kurt 3 too.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: `Pay online ${raw(37000)}` })).not.toBeInTheDocument()

    await user.click(pay)
    await vi.waitFor(() => {
      expect(orders).toEqual([twoCourts.orderId])
    })
  })

  it('on a single court the sums are one, and there is nothing to explain', async () => {
    renderDetail(myBooking({ ...FUTURE, qrToken: 'qr', payment: unpaid, orderPayableMinor: 37000 }))

    expect(await screen.findByRole('button', { name: `Pay online ${raw(37000)}` })).toBeInTheDocument()
    expect(screen.queryByText(/whole order/)).not.toBeInTheDocument()
  })
})
