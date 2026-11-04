import { generatePath, Route, Routes } from 'react-router'
import { http } from 'msw'
import { vi } from 'vitest'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { PASSES_ROUTE, PAYMENT_RETURN_ROUTE, WALLET_ROUTE } from 'src/app/routes'
import { stenaCentre } from 'src/test/fixtures/centre-context'
import { confirmedOrder, heldOrder, myOrderHandler, ORDER_ID, orderHandler } from 'src/test/mocks/checkout.mock'
import { GATEWAY_URL, myPayment, PAYMENT_ID, receipt, refreshHandler } from 'src/test/mocks/payments.mock'
import { failure } from 'src/test/mocks/respond'
import { entryOf, fullWalletHandler, walletEntriesHandler, walletOf } from 'src/test/mocks/wallet.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'
import { leavePage } from 'src/utils/leavePage'

import { PaymentReturnView } from './PaymentReturnView'

import type { MyOrderDto, MyPaymentDto } from 'src/api/model'

vi.mock('src/utils/leavePage', () => ({ leavePage: vi.fn() }))

const RESUME = 'Continue the payment'
const PAID_AT = new Date().toISOString()
const WAITING = 'Waiting for the payment to be confirmed'

const paidOrder = (): MyOrderDto => {
  const order = confirmedOrder(37000)
  const payment = { state: 'paid', payLater: false, settledMinor: 37000, outstandingMinor: 0 } as const
  return {
    ...order,
    payment,
    bookings: order.bookings.map((booking) => ({ ...booking, status: 'confirmed_paid', payment })),
  }
}

const renderReturn = (answers: (MyPaymentDto | Response)[], order: MyOrderDto | Response = paidOrder()) => {
  const calls: string[] = []
  server.use(refreshHandler(answers, calls), myOrderHandler(order), orderHandler(heldOrder()))
  renderWithProviders(
    <Routes>
      <Route path={PAYMENT_RETURN_ROUTE} element={<PaymentReturnView />} />
    </Routes>,
    // The URL says paid; only the server's answer may.
    { route: `${generatePath(PAYMENT_RETURN_ROUTE, { paymentId: PAYMENT_ID })}?status=PAID&refId=1` },
  )
  return { calls }
}

const paid = (change: Partial<MyPaymentDto> = {}) =>
  myPayment({ status: 'paid', outcome: 'paid', paidAt: '2026-10-30T15:01:00.000Z', holdExpiresAt: null, ...change })

describe('PaymentReturnView', () => {
  it('shows the not-found state for an id that is no payment id, asking once (breaker C2)', async () => {
    const { calls } = renderReturn([failure(400, 'VALIDATION_FAILED')])

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(screen.queryByText(WAITING)).not.toBeInTheDocument()
    expect(calls).toHaveLength(1)
  })

  it('waits while the server says pending, whatever the URL says', async () => {
    renderReturn([myPayment()], confirmedOrder(37000))

    expect(await screen.findByRole('heading', { name: 'Waiting for the payment to be confirmed' })).toBeInTheDocument()
    expect(
      screen.getByText("You don't need to reload the page. The result will show here by itself."),
    ).toBeInTheDocument()
    expect(await screen.findByText('Online payment')).toBeInTheDocument()
    expect(screen.getByText(/^CZK.370$/)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Paid' })).not.toBeInTheDocument()
  })

  it('offers the way back to the gateway while the payment is live', async () => {
    renderReturn([myPayment({ redirectUrl: GATEWAY_URL })], confirmedOrder(37000))

    await userEvent.click(await screen.findByRole('button', { name: RESUME }))
    expect(leavePage).toHaveBeenCalledWith(GATEWAY_URL)
  })

  it('has no way back to the gateway before the gateway has answered', async () => {
    renderReturn([myPayment()], confirmedOrder(37000))

    expect(await screen.findByText(WAITING)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: RESUME })).not.toBeInTheDocument()
  })

  it('asks every 3 s, says paid when the server does, with the code and no document', async () => {
    const { calls } = renderReturn([myPayment(), paid({ documents: [receipt(true)] })])

    await screen.findByRole('heading', { name: 'Waiting for the payment to be confirmed' })
    expect(await screen.findByRole('heading', { name: 'Paid' }, { timeout: 5000 })).toBeInTheDocument()
    expect(calls.length).toBeGreaterThanOrEqual(2)
    expect(await screen.findByText('Show this code at the reception')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /TEST-1a2b3c4d/ })).not.toBeInTheDocument()
    expect(screen.getByText(/^Paid CZK.370$/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'My bookings' })).toBeInTheDocument()
  })

  describe('the moment of a paid booking', () => {
    const fresh = () => paid({ paidAt: new Date().toISOString() })
    const orderMark = () => screen.getByTestId('order-mark').dataset.moment

    beforeEach(() => {
      window.sessionStorage.clear()
    })

    it('shows none while it waits, plays when the answer comes, and never again', async () => {
      renderReturn([myPayment(), fresh()])
      await screen.findByRole('heading', { name: WAITING })
      expect(screen.queryByTestId('order-mark')).not.toBeInTheDocument()
      await screen.findByText('Show this code at the reception', {}, { timeout: 5000 })
      expect(orderMark()).toBe('play')
      cleanup()
      renderReturn([fresh()])
      await screen.findByText('Show this code at the reception')
      expect(orderMark()).toBe('still')
    })

    it('stays still for a payment long past', async () => {
      renderReturn([paid()])
      await screen.findByText('Show this code at the reception')
      expect(orderMark()).toBe('still')
    })
  })

  it('stops asking once it is paid', async () => {
    const { calls } = renderReturn([paid({ documents: [receipt(true)] })])

    expect(await screen.findByText('Show this code at the reception')).toBeInTheDocument()
    expect(calls).toHaveLength(1)
  })

  describe('with Rezervace off', () => {
    const renderOff = (payment: MyPaymentDto) => {
      let ordersAsked = 0
      server.use(
        refreshHandler([payment]),
        http.get('http://localhost/api/me/orders/:orderId', () => {
          ordersAsked += 1
          return failure(404, 'MODULE_OFF')
        }),
        http.get('http://localhost/api/bookings/orders/:orderId', () => {
          ordersAsked += 1
          return failure(404, 'MODULE_OFF')
        }),
      )
      renderWithProviders(
        <Routes>
          <Route path={PAYMENT_RETURN_ROUTE} element={<PaymentReturnView />} />
        </Routes>,
        { route: generatePath(PAYMENT_RETURN_ROUTE, { paymentId: PAYMENT_ID }), centre: stenaCentre },
      )
      return () => ordersAsked
    }
    const noBookingLink = () => {
      expect(screen.queryByRole('link', { name: /book/iu })).not.toBeInTheDocument()
    }

    it('paid: the plain result, with no order asked and no way to a booking', async () => {
      const ordersAsked = renderOff(paid({ amountMinor: 18500 }))

      expect(await screen.findByText(/is paid\.$/u)).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'My payments' })).toBeInTheDocument()
      noBookingLink()
      expect(ordersAsked()).toBe(0)
    })

    it.each(['cancelled', 'failed'] as const)('%s: no money moved, and the way on is the payments', async (outcome) => {
      const ordersAsked = renderOff(myPayment({ status: outcome, outcome }))

      expect(await screen.findByText('No money moved.')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'My payments' })).toBeInTheDocument()
      noBookingLink()
      expect(ordersAsked()).toBe(0)
    })

    it('returned: no new booking is offered', async () => {
      renderOff(myPayment({ status: 'paid', outcome: 'returned' }))

      expect(await screen.findByRole('link', { name: 'My payments' })).toBeInTheDocument()
      noBookingLink()
    })
  })

  it('shows a paid debt as a plain result', async () => {
    renderReturn([paid({ heldOrderId: null, orderIds: ['a', 'b'], amountMinor: 18500 })])

    expect(await screen.findByRole('heading', { name: 'Paid' })).toBeInTheDocument()
    expect(screen.getByText(/^Your debt of CZK.185 is paid.$/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'My payments' })).toHaveAttribute('href', '/profile/payments')
  })

  it('offers the way back to checkout with the countdown after a cancel', async () => {
    renderReturn([myPayment({ status: 'cancelled', outcome: 'cancelled' })], confirmedOrder(37000))

    expect(await screen.findByRole('heading', { name: 'The payment is cancelled' })).toBeInTheDocument()
    expect(await screen.findByRole('timer')).toHaveTextContent('15:00')
    expect(screen.getByRole('link', { name: 'Back to payment' })).toHaveAttribute('href', `/book/checkout/${ORDER_ID}`)
  })

  it('offers a retry after a failure', async () => {
    renderReturn([myPayment({ status: 'failed', outcome: 'failed' })], confirmedOrder(37000))

    expect(await screen.findByRole('heading', { name: "The payment didn't go through" })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Try again' })).toHaveAttribute('href', `/book/checkout/${ORDER_ID}`)
  })

  it('offers a new booking where the hold is gone', async () => {
    renderReturn([myPayment({ status: 'cancelled', outcome: 'cancelled', holdExpiresAt: null })], confirmedOrder(37000))

    expect(await screen.findByText("We're no longer holding this time. Please choose it again.")).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Book again' })).toBeInTheDocument()
    expect(screen.queryByRole('timer')).not.toBeInTheDocument()
  })

  it('a product has its own line, not the one about a booking', async () => {
    renderReturn([
      myPayment({ status: 'paid', outcome: 'failed', heldOrderId: null, holdExpiresAt: null, productName: 'Mix 8' }),
    ])

    expect(await screen.findByText('No money moved and you did not get the product.')).toBeInTheDocument()
    expect(screen.queryByText(/from your booking/)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to passes' })).toHaveAttribute('href', PASSES_ROUTE)
    expect(screen.queryByRole('link', { name: 'My bookings' })).not.toBeInTheDocument()
  })

  describe('a product (G-V7)', () => {
    const product = (change: Partial<MyPaymentDto> = {}) =>
      paid({
        heldOrderId: null,
        bookingIds: [],
        items: [{ purpose: 'charge', activityName: null, resourceName: null, bookingStatus: null }],
        productName: 'Mix 8',
        productKind: 'pass',
        amountMinor: 180000,
        documents: [receipt(true)],
        ...change,
      })

    it('paid: what was bought and the way to the passes, no QR code', async () => {
      renderReturn([product()])

      expect(await screen.findByRole('heading', { name: 'Paid' })).toBeInTheDocument()
      expect(screen.getByText('Mix 8')).toBeInTheDocument()
      expect(screen.getByText('Online payment')).toBeInTheDocument()
      expect(screen.getByText(/^Paid CZK.1,800$/)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /TEST-1a2b3c4d/ })).not.toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'My passes' })).toHaveAttribute('href', PASSES_ROUTE)
    })

    it('a voucher says where its PDF will be and offers no link to it', async () => {
      renderReturn([product({ productKind: 'gift_voucher', productName: 'Poukaz 500 Kč' })])

      expect(await screen.findByText('You will find the PDF in your account once it is ready.')).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: /PDF/ })).not.toBeInTheDocument()
    })

    it('a membership shows its dates, and credit for it all reads "From credit"', async () => {
      renderReturn([
        product({
          productKind: 'membership',
          tender: 'credit',
          membership: { startsOn: '2026-11-09', endsOn: '2027-11-08' },
        }),
      ])

      expect(await screen.findByText(/^09\/11\/2026 – 08\/11\/2027$/)).toBeInTheDocument()
      expect(screen.getByText('From credit')).toBeInTheDocument()
      expect(screen.queryByText('Online payment')).not.toBeInTheDocument()
    })

    it('part by credit: both lines', async () => {
      renderReturn([product({ amountMinor: 56000, creditDrawMinor: 124000 })])

      expect(await screen.findByText('From credit')).toBeInTheDocument()
      expect(screen.getByText(/^CZK.1,240$/)).toBeInTheDocument()
      expect(screen.getByText('Online payment')).toBeInTheDocument()
      expect(screen.getByText(/^Paid CZK.560$/)).toBeInTheDocument()
    })

    it('waiting: the product and its amount', async () => {
      renderReturn([myPayment({ heldOrderId: null, holdExpiresAt: null, bookingIds: [], productName: 'Mix 8' })])

      expect(await screen.findByRole('heading', { name: WAITING })).toBeInTheDocument()
      expect(screen.getByText('Mix 8')).toBeInTheDocument()
    })

    it('cancelled: nothing was bought, and the way back to the passes', async () => {
      renderReturn([
        myPayment({
          status: 'cancelled',
          outcome: 'cancelled',
          heldOrderId: null,
          holdExpiresAt: null,
          bookingIds: [],
          productName: 'Mix 8',
        }),
      ])

      expect(await screen.findByRole('heading', { name: 'The payment is cancelled' })).toBeInTheDocument()
      expect(screen.getByText('No money moved and you did not get the product.')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Back to passes' })).toHaveAttribute('href', PASSES_ROUTE)
    })
  })

  it('says the money is going back, never that it went back, when it came too late', async () => {
    renderReturn([myPayment({ status: 'paid', outcome: 'returned', holdExpiresAt: null })], confirmedOrder(37000))

    expect(await screen.findByRole('heading', { name: "We're returning the payment" })).toBeInTheDocument()
    expect(screen.getByText(/The payment arrived after the booking ran out/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Book again' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'My payments' })).toBeInTheDocument()
  })

  it('a product that came too late says so, and offers no booking', async () => {
    renderReturn(
      [
        myPayment({
          status: 'paid',
          outcome: 'returned',
          heldOrderId: null,
          holdExpiresAt: null,
          productName: 'Mix 8',
        }),
      ],
      confirmedOrder(37000),
    )

    expect(await screen.findByRole('heading', { name: "We're returning the payment" })).toBeInTheDocument()
    expect(screen.getByText(/the product could no longer be issued/)).toBeInTheDocument()
    expect(screen.queryByText(/booking ran out/)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Book again' })).not.toBeInTheDocument()
  })

  it('all of it going back as surplus reads as returned, with its reason and the refund', async () => {
    renderReturn(
      [
        myPayment({
          status: 'paid',
          outcome: 'returned',
          invoiceAllowed: false,
          holdExpiresAt: null,
          refunds: [
            { amountMinor: 37000, target: 'original_method', status: 'pending', tender: 'gateway', reason: 'surplus' },
          ],
        }),
      ],
      confirmedOrder(37000),
    )

    expect(await screen.findByRole('heading', { name: "We're returning the payment" })).toBeInTheDocument()
    expect(screen.getByText(/By then there was nothing left to pay/)).toBeInTheDocument()
    expect(screen.queryByText(/after the booking ran out/)).not.toBeInTheDocument()
    expect(screen.getByText(/CZK\s370/u, { selector: 'p' })).toBeInTheDocument()
  })

  it("answers 404 for another customer's payment", async () => {
    renderReturn([failure(404, 'NOT_FOUND')])

    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Paid' })).not.toBeInTheDocument()
  })

  describe('after two minutes', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('stops asking and says the check goes on in the background', async () => {
      const { calls } = renderReturn([myPayment()], confirmedOrder(37000))

      await screen.findByRole('heading', { name: 'Waiting for the payment to be confirmed' })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000)
      })

      expect(await screen.findByText(/This is taking longer than usual/)).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'My payments' })).toBeInTheDocument()
      const asked = calls.length
      expect(asked).toBeGreaterThan(30)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000)
      })
      await waitFor(() => {
        expect(calls).toHaveLength(asked)
      })
    })
  })
})

describe('PaymentReturnView for a top-up', () => {
  const topUp = (change: Partial<MyPaymentDto> = {}) =>
    myPayment({
      topUp: true,
      heldOrderId: null,
      holdExpiresAt: null,
      orderIds: [ORDER_ID],
      bookingIds: [],
      items: [],
      amountMinor: 75000,
      ...change,
    })

  const renderTopUp = (
    answers: (MyPaymentDto | Response)[],
    newest = [entryOf({ amountMinor: 75000, at: PAID_AT })],
  ) => {
    server.use(
      fullWalletHandler(walletOf({ balanceMinor: 199000, availableMinor: 199000 })),
      walletEntriesHandler(newest),
    )
    return renderReturn(answers)
  }

  const done = (change: Partial<MyPaymentDto> = {}) =>
    topUp({ status: 'paid', outcome: 'paid', paidAt: PAID_AT, documents: [receipt(true)], ...change })

  const moment = () => screen.getByTestId('top-up-mark').dataset.moment

  beforeEach(() => {
    window.sessionStorage.clear()
  })

  it('waits with what it was for and never says paid from the URL', async () => {
    const wallet = vi.fn()
    server.use(http.get('http://localhost/api/me/wallet', wallet))
    renderReturn([topUp({ redirectUrl: GATEWAY_URL })])
    expect(await screen.findByRole('heading', { name: WAITING })).toBeInTheDocument()
    expect(screen.getByText('Credit top-up')).toBeInTheDocument()
    expect(screen.getByText(/^CZK\s750$/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: RESUME })).toBeInTheDocument()
    expect(screen.queryByText('Your credit is topped up')).not.toBeInTheDocument()
    expect(wallet).not.toHaveBeenCalled()
  })

  it('offers no way back to the booking while the top-up is still pending', async () => {
    window.sessionStorage.setItem('bts-booking-return', JSON.stringify({ path: '/book/a1', at: Date.now() }))
    renderTopUp([topUp({ redirectUrl: GATEWAY_URL })])
    expect(await screen.findByRole('heading', { name: WAITING })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Back to booking' })).not.toBeInTheDocument()
  })

  it('says done with the balance from the server, what was added and charged, and no document', async () => {
    renderTopUp([done()])
    expect(await screen.findByRole('heading', { name: 'Your credit is topped up' })).toBeInTheDocument()
    expect(screen.getByText('New balance')).toBeInTheDocument()
    expect(await screen.findByText(/^\+CZK\s750$/)).toBeInTheDocument()
    expect(await screen.findByText(/^CZK\s1,990$/, {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByText(/^Paid CZK\s750 · Google Pay$/)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/^Your credit is topped up\. New balance CZK\s1,990\.$/)
    expect(screen.queryByRole('button', { name: /TEST-1a2b3c4d/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to credit' })).toHaveAttribute('href', WALLET_ROUTE)
  })

  it('leads back to the booking the customer left to top up, the wallet one tap away (plan §1)', async () => {
    window.sessionStorage.setItem(
      'bts-booking-return',
      JSON.stringify({ path: '/book/a1?date=2026-11-12', at: Date.now() }),
    )
    renderTopUp([done()])
    const back = await screen.findByRole('link', { name: 'Back to booking' })
    expect(back).toHaveAttribute('href', '/book/a1?date=2026-11-12')
    expect(screen.getByRole('button', { name: 'Back to credit' })).toBeInTheDocument()
    await userEvent.setup().click(back)
    expect(window.sessionStorage.getItem('bts-booking-return')).toBeNull()
  })

  it.each([
    ['over an hour old', { path: '/book/a1', at: Date.now() - 3_700_000 }],
    ['not a path of this app', { path: '//evil.test/x', at: Date.now() }],
    ['a backslash path', { path: String.raw`/\evil.test`, at: Date.now() }],
    ['a path with a control character', { path: `/book/a1${String.fromCharCode(9)}/evil`, at: Date.now() }],
  ])('leads to the wallet alone when the booking left is %s', async (_, stored) => {
    window.sessionStorage.setItem('bts-booking-return', JSON.stringify(stored))
    renderTopUp([done()])
    expect(await screen.findByRole('link', { name: 'Back to credit' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Back to booking' })).not.toBeInTheDocument()
  })

  it('counts up from the balance before, while the way back already works', async () => {
    renderTopUp([done()])
    expect(await screen.findByText(/^CZK\s1,240$/)).toBeInTheDocument()
    expect(moment()).toBe('play')
    expect(screen.getByRole('link', { name: 'Back to credit' })).toBeVisible()
    expect(await screen.findByText(/^CZK\s1,990$/, {}, { timeout: 3000 })).toBeInTheDocument()
  })

  it('invents no balance before when something newer moved the account: it shows the figure', async () => {
    renderTopUp([done()], [entryOf({ kind: 'booking', amountMinor: -30000, method: null, at: PAID_AT })])
    expect(await screen.findByText(/^CZK\s1,990$/)).toBeInTheDocument()
    expect(screen.queryByText(/^CZK\s1,240$/)).not.toBeInTheDocument()
    expect(screen.getByText(/^Paid CZK\s750 · online$/)).toBeInTheDocument()
  })

  it('plays once: back on the page it is the finished state', async () => {
    renderTopUp([done()])
    await screen.findByRole('heading', { name: 'Your credit is topped up' })
    expect(moment()).toBe('play')
    cleanup()
    renderTopUp([done()])
    await screen.findByRole('heading', { name: 'Your credit is topped up' })
    expect(moment()).toBe('still')
    expect(await screen.findByText(/^CZK\s1,990$/)).toBeInTheDocument()
  })

  it('plays nothing for an old payment opened again', async () => {
    renderTopUp([done({ paidAt: '2026-01-01T10:00:00.000Z' })])
    await screen.findByRole('heading', { name: 'Your credit is topped up' })
    expect(moment()).toBe('still')
  })

  it('with reduced motion the finished state comes at once', async () => {
    mockViewport('phone', { reducedMotion: true })
    renderTopUp([done()])
    await screen.findByRole('heading', { name: 'Your credit is topped up' })
    expect(moment()).toBe('still')
    expect(await screen.findByText(/^CZK\s1,990$/)).toBeInTheDocument()
    expect(screen.queryByText(/^CZK\s1,240$/)).not.toBeInTheDocument()
  })

  it('shows no celebration while it waits, and plays when the answer comes', async () => {
    renderTopUp([topUp(), done()])
    expect(await screen.findByRole('heading', { name: WAITING })).toBeInTheDocument()
    expect(screen.queryByTestId('top-up-mark')).not.toBeInTheDocument()
    await screen.findByRole('heading', { name: 'Your credit is topped up' }, { timeout: 5000 })
    expect(moment()).toBe('play')
  })

  it.each([
    ['cancelled', 'The payment is cancelled'],
    ['failed', "The payment didn't go through"],
  ] as const)('%s: nothing was posted, and the way back is the wallet', async (outcome, title) => {
    renderTopUp([topUp({ status: outcome, outcome })])
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument()
    expect(screen.getByText('We did not top up your credit. You can try again.')).toBeInTheDocument()
    expect(screen.getByText('Credit top-up')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to credit' })).toHaveAttribute('href', WALLET_ROUTE)
    expect(screen.queryByText('New balance')).not.toBeInTheDocument()
  })

  it('moves from waiting to done on the answer alone', async () => {
    renderTopUp([topUp(), done()])
    expect(await screen.findByRole('heading', { name: WAITING })).toBeInTheDocument()
    expect(
      await screen.findByRole('heading', { name: 'Your credit is topped up' }, { timeout: 5000 }),
    ).toBeInTheDocument()
  })
})
