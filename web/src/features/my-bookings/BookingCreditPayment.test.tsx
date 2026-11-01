import { Route, Routes } from 'react-router'
import { http, HttpResponse } from 'msw'
import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { MY_BOOKING_ROUTE } from 'src/app/routes'
import { myBooking, myBookingHandler, SQUASH_K2_ID } from 'src/test/mocks/myBookings.mock'
import { failure, isAuthorized, unauthorized } from 'src/test/mocks/respond'
import { fullWalletHandler, walletOf } from 'src/test/mocks/wallet.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { formatMoney } from 'src/utils/money'

import { BookingDetailView } from './BookingDetailView'
import { myBookingPath } from './myBookings.queries'

import type { CreditSpendReqDto, MyBookingDto } from 'src/api/model'

const API = 'http://localhost/api'
const czk = (minor: number) => formatMoney(minor, 'CZK', 'en')
const plain = (minor: number) => czk(minor).replace(/\s/g, ' ')

const FUTURE = '2099-01-01T10:00:00.000Z'

const paidOf = (change: Partial<MyBookingDto>) =>
  myBooking({
    status: 'confirmed_paid',
    totalMinor: 32000,
    endsAt: FUTURE,
    payment: { state: 'paid', payLater: false, settledMinor: 32000, outstandingMinor: 0 },
    ...change,
  })

const unpaid = myBooking({
  status: 'confirmed_unpaid',
  totalMinor: 32000,
  endsAt: FUTURE,
  payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 32000 },
})

const orderHandler = (outstandingMinor: () => number) =>
  http.get(`${API}/me/orders/:orderId`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const settledMinor = 32000 - outstandingMinor()
    return HttpResponse.json({
      orderId: unpaid.orderId,
      bookings: [unpaid],
      totalMinor: 32000,
      payment: { state: 'unpaid', payLater: true, settledMinor, outstandingMinor: outstandingMinor() },
      benefit: null,
      emailQueued: false,
    })
  })

const renderDetail = (booking: MyBookingDto | MyBookingDto[]) => {
  server.use(myBookingHandler(Array.isArray(booking) ? booking : [booking]))
  renderWithProviders(
    <Routes>
      <Route path={MY_BOOKING_ROUTE} element={<BookingDetailView />} />
    </Routes>,
    { route: myBookingPath(SQUASH_K2_ID) },
  )
  return userEvent.setup()
}

describe('the booking detail, paid by credit', () => {
  it('paid wholly from credit reads one line', async () => {
    renderDetail(paidOf({ creditMinor: 32000 }))

    expect(await screen.findByText(`Paid with credit · ${plain(32000)}`)).toBeInTheDocument()
    expect(screen.queryByText(/^Paid online/)).not.toBeInTheDocument()
    expect(screen.queryByText(`Paid · ${plain(32000)}`)).not.toBeInTheDocument()
  })

  it('a mixed booking shows both lines', async () => {
    renderDetail(paidOf({ creditMinor: 24000, gatewayMinor: 8000 }))

    expect(await screen.findByText(`Paid with credit · ${plain(24000)}`)).toBeInTheDocument()
    expect(screen.getByText(`Paid online · ${plain(8000)}`)).toBeInTheDocument()
  })

  it('credit with the rest at the desk shows what was paid and what is due', async () => {
    server.use(
      fullWalletHandler(() => walletOf({ availableMinor: 0, balanceMinor: 0 })),
      orderHandler(() => 12000),
    )
    renderDetail(
      paidOf({
        status: 'confirmed_unpaid',
        creditMinor: 20000,
        payment: { state: 'partly_paid', payLater: true, settledMinor: 20000, outstandingMinor: 12000 },
      }),
    )

    expect(await screen.findByText(`Paid with credit · ${plain(20000)}`)).toBeInTheDocument()
    expect(await screen.findByText(new RegExp(czk(12000).replace(/\s/g, '\\s')))).toBeInTheDocument()
  })

  it('a booking without credit keeps its one line', async () => {
    renderDetail(paidOf({ gatewayMinor: 32000 }))

    expect(await screen.findByText(`Paid · ${plain(32000)}`)).toBeInTheDocument()
    expect(screen.queryByText(/^Paid online/)).not.toBeInTheDocument()
  })
})

describe('the booking detail, paying from credit', () => {
  const spendHandler = (bodies: CreditSpendReqDto[], answer: () => Response) =>
    http.post(`${API}/me/orders/:orderId/credit-spend`, async ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      bodies.push((await request.json()) as CreditSpendReqDto)
      return answer()
    })

  it('offers what credit can cover beside the online payment, and sends the figure shown', async () => {
    const bodies: CreditSpendReqDto[] = []
    let paid = false
    server.use(
      fullWalletHandler(() => walletOf({ availableMinor: 20000, balanceMinor: 20000 })),
      orderHandler(() => (paid ? 12000 : 32000)),
      spendHandler(bodies, () => {
        paid = true
        return HttpResponse.json({ id: 'p', amountMinor: 20000 }, { status: 201 })
      }),
    )
    const user = renderDetail({ ...unpaid, orderCreditDrawMinor: 20000 })

    await screen.findByRole('button', { name: `Pay online ${czk(32000)}` })
    await user.click(await screen.findByRole('button', { name: `Pay from credit ${czk(20000)}` }))

    expect(await screen.findByText(`We paid ${plain(20000)} from your credit.`)).toBeInTheDocument()
    expect(bodies).toEqual([{ expectedMinor: 20000 }])
  })

  it("shows the server's figure and not the balance: the deposit stays on the credit", async () => {
    server.use(
      fullWalletHandler(() => walletOf({ availableMinor: 120000, balanceMinor: 120000, depositMinor: 100000 })),
      orderHandler(() => 32000),
    )
    renderDetail({ ...unpaid, orderCreditDrawMinor: 20000 })

    expect(await screen.findByRole('button', { name: `Pay from credit ${czk(20000)}` })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: `Pay from credit ${czk(32000)}` })).not.toBeInTheDocument()
  })

  it('offers no payment at all when the order has nothing left to pay, whatever the booking shows', async () => {
    server.use(
      fullWalletHandler(() => walletOf({ availableMinor: 20000, balanceMinor: 20000 })),
      orderHandler(() => 0),
    )
    renderDetail({ ...unpaid, orderPayableMinor: 0, payment: { ...unpaid.payment, outstandingMinor: 40000 } })

    expect(await screen.findByRole('button', { name: 'Add to calendar' })).toBeInTheDocument()
    // Both buttons wait for their own requests: give them the time to come.
    await expect(screen.findByRole('button', { name: /^Pay (online|from credit)/ }, { timeout: 500 })).rejects.toThrow()
  })

  it('has no credit button where the server draws nothing, whatever the balance, and the online one stays filled', async () => {
    server.use(
      fullWalletHandler(() => walletOf({ availableMinor: 120000, balanceMinor: 120000 })),
      orderHandler(() => 32000),
    )
    renderDetail(unpaid)

    expect(await screen.findByRole('button', { name: `Pay online ${czk(32000)}` })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Pay from credit/ })).not.toBeInTheDocument()
  })

  it('CREDIT_CHANGED: the next tap goes with the server’s figure', async () => {
    const bodies: CreditSpendReqDto[] = []
    server.use(
      orderHandler(() => 32000),
      spendHandler(bodies, () => failure(409, 'CREDIT_CHANGED', ['5000'])),
    )
    const user = renderDetail({ ...unpaid, orderCreditDrawMinor: 20000 })

    await user.click(await screen.findByRole('button', { name: `Pay from credit ${czk(20000)}` }))

    expect(await screen.findByRole('button', { name: `Pay from credit ${czk(5000)}` })).toBeInTheDocument()
    expect(within(document.body).getByText('The credit balance has changed. Check the amount.')).toBeInTheDocument()
  })
})
