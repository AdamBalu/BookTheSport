import { Route, Routes } from 'react-router'
import { http, HttpResponse } from 'msw'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { BOOK_ROUTE, BOOKING_CONFIRMED_ROUTE, CHECKOUT_ROUTE, CHECKOUT_START_ROUTE } from 'src/app/routes'
import { exactly } from 'src/test/exactly'
import {
  BALLS_ID,
  BOOKING_2_ID,
  confirmedOrder,
  confirmHandler,
  heldOrder,
  holdHandler,
  KURT_2_ID,
  KURT_3_ID,
  myOrderHandler,
  ORDER_ID,
  orderHandler,
  priceHandler,
  quoteOf,
  RACKET_ID,
  releaseHandler,
  selection,
} from 'src/test/mocks/checkout.mock'
import { failure } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { formatMoney } from 'src/utils/money'

import { checkoutPath, checkoutStartPath } from './checkout.selection'
import { CheckoutStartView } from './CheckoutStartView'
import { CheckoutView } from './CheckoutView'
import { ConfirmedView } from './ConfirmedView'

import type {
  BookingPriceDto,
  BookingPriceRequestDto,
  ConfirmOrderDto,
  CreateHoldDto,
  ErrorCode,
  HeldOrderDto,
  MyOrderDto,
  UnpricedQuoteDto,
} from 'src/api/model'

const czk = (minor: number) => formatMoney(minor, 'CZK', 'en')

type Scenario = {
  courts?: string[]
  order?: HeldOrderDto | [ErrorCode, string[]]
  payLater?: boolean
  confirmAnswers?: (MyOrderDto | Response)[]
  price?: (body: BookingPriceRequestDto) => BookingPriceDto | Response
  route?: string
}

const renderCheckout = ({
  courts = [KURT_2_ID],
  order,
  payLater = true,
  confirmAnswers = [],
  price,
  route,
}: Scenario = {}) => {
  const holds: CreateHoldDto[] = []
  const prices: BookingPriceRequestDto[] = []
  const confirms: ConfirmOrderDto[] = []
  const released: string[] = []
  server.use(
    priceHandler(prices, price ?? ((body) => quoteOf(body, { payLater }))),
    holdHandler(holds, order ?? heldOrder(courts)),
    confirmHandler(confirms, confirmAnswers),
    releaseHandler(released),
  )
  const user = userEvent.setup()
  const view = renderWithProviders(
    <Routes>
      <Route path={CHECKOUT_START_ROUTE} element={<CheckoutStartView />} />
      <Route path={CHECKOUT_ROUTE} element={<CheckoutView />} />
      <Route path={BOOKING_CONFIRMED_ROUTE} element={<ConfirmedView />} />
      <Route path={`${BOOK_ROUTE}/:activityId`} element={<p>Picker</p>} />
    </Routes>,
    { route: route ?? checkoutStartPath(selection(courts)) },
  )
  return { user, holds, prices, confirms, released, unmount: view.unmount }
}

const unpricedAnswer = () =>
  HttpResponse.json<UnpricedQuoteDto>({ priced: false, reason: 'no_price_list', date: '2026-11-02', minute: 1080 })
const confirmButton = () => screen.findByRole('button', { name: 'Confirm booking' })

// A re-price waits out the 200 ms debounce, the request and the total's glide.
const GLIDE_WAIT_MS = 3000
const findTotal = (minor: number) => screen.findByText(exactly(czk(minor)), undefined, { timeout: GLIDE_WAIT_MS })

describe('CheckoutView', () => {
  // An unmounted checkout releases its order one task later; let that happen inside the test that left it.
  afterEach(async () => {
    cleanup()
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
  })

  it('holds the selection and shows the court, the countdown, the one payment method and the total', async () => {
    const { holds } = renderCheckout()

    expect(await screen.findByText('Squash · Kurt 2')).toBeInTheDocument()
    expect(screen.getByText('Mon 02/11 · 18:00–19:00 · 60 min')).toBeInTheDocument()
    expect(screen.getByRole('timer')).toHaveTextContent('We hold the court for 15:00 more')
    expect(screen.getByRole('heading', { name: 'Add-ons' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'At the reception on arrival' })).toBeChecked()
    expect(screen.getByText('Kurt 2 · 60 min')).toBeInTheDocument()
    expect(screen.getAllByText(exactly(czk(37000)))).not.toHaveLength(0)
    expect(screen.getByText('You pay at the reception on arrival.')).toBeInTheDocument()
    expect(holds).toEqual([selection()])
  })

  it('opens a held order again from its own address', async () => {
    server.use(orderHandler(heldOrder()))
    renderCheckout({ route: checkoutPath(ORDER_ID) })

    expect(await screen.findByText('Squash · Kurt 2')).toBeInTheDocument()
    expect(screen.getByRole('timer')).toHaveTextContent('15:00')
  })

  it('tells a customer who must prepay so, without holding anything', async () => {
    const { holds } = renderCheckout({ payLater: false })

    expect(
      await screen.findByText(
        'This booking has to be paid in advance. We do not offer online payment yet; please book at the reception.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Choose again' })).toBeInTheDocument()
    expect(holds).toEqual([])
  })

  it('shows why the api refused the hold, the court limit with its number', async () => {
    renderCheckout({ order: ['HOLD_LIMIT_REACHED', ['2']] })

    expect(
      await screen.findByText(
        'You can have at most 2 courts in progress at once. Finish or cancel your previous selection.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('We could not hold this time')).toBeInTheDocument()
  })

  it('re-prices the chosen add-ons and confirms with the quoted fingerprint, then shows the confirmed booking', async () => {
    const { user, prices, confirms } = renderCheckout({ confirmAnswers: [confirmedOrder(46000)] })
    await user.click(await screen.findByRole('checkbox', { name: /Balls/ }))
    await user.click(await screen.findByRole('button', { name: 'More: Balls' }))
    await user.click(screen.getByRole('checkbox', { name: /Racket hire/ }))

    expect(await screen.findByText('Balls · 2 pcs')).toBeInTheDocument()
    expect(await findTotal(46000)).toBeInTheDocument()
    await user.click(await confirmButton())

    expect(await screen.findByRole('heading', { name: 'Booked' })).toBeInTheDocument()
    expect(screen.getByTestId('order-mark')).toHaveAttribute('data-moment', 'play')
    expect(screen.getByRole('img', { name: 'Code for the reception' })).toBeInTheDocument()
    expect(screen.getByText(exactly(`At the reception · ${czk(46000)}`))).toBeInTheDocument()
    expect(screen.queryByText(/We sent/)).not.toBeInTheDocument()
    const chosen = [
      { addOnId: RACKET_ID, quantity: 1 },
      { addOnId: BALLS_ID, quantity: 2 },
    ]
    expect(prices.at(-1)?.courts).toEqual([
      { resourceId: KURT_2_ID, startsAt: '2026-11-02T18:00:00.000+01:00', minutes: 60, addOns: chosen },
    ])
    expect(confirms).toEqual([
      {
        remainder: 'pay_later',
        addOns: chosen.map((addOn) => ({ bookingId: BOOKING_2_ID, ...addOn })),
        expectedFingerprint: 'a'.repeat(64),
        acceptTermsVersion: null,
      },
    ])
  })

  it('checks out two courts as one order, with add-ons per court and one code per court', async () => {
    const courts = [KURT_2_ID, KURT_3_ID]
    const { user, holds, confirms } = renderCheckout({ courts, confirmAnswers: [confirmedOrder(79000, courts)] })

    expect(await screen.findByText('Squash · 2 courts')).toBeInTheDocument()
    expect(screen.getByRole('timer')).toHaveTextContent('We hold the courts for 15:00 more')
    expect(screen.getByText('Kurt 2 · 18:00–19:00')).toBeInTheDocument()
    expect(screen.getByText('Kurt 3 · 18:00–19:00')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Add-ons · Kurt 3' })).toBeInTheDocument()
    expect(await findTotal(74000)).toBeInTheDocument()
    const [racketOnKurt2] = screen.getAllByRole('checkbox', { name: /Racket hire/ })
    if (racketOnKurt2) await user.click(racketOnKurt2)

    expect(await findTotal(79000)).toBeInTheDocument()
    await user.click(await confirmButton())

    expect(await screen.findByRole('heading', { name: 'Booked' })).toBeInTheDocument()
    expect(screen.getAllByRole('img', { name: 'Code for the reception' })).toHaveLength(2)
    expect(screen.getByRole('heading', { name: 'Kurt 3' })).toBeInTheDocument()
    expect(screen.getByText('Each court has its own code for the reception.')).toBeInTheDocument()
    expect(holds).toEqual([selection(courts)])
    expect(confirms[0]?.addOns).toEqual([{ bookingId: BOOKING_2_ID, addOnId: RACKET_ID, quantity: 1 }])
  })

  it('shows a changed price, glides the total to it and confirms again with the new fingerprint', async () => {
    let court = 37000
    const { user, confirms } = renderCheckout({
      price: (body) =>
        quoteOf(body, { courtMinor: court, fingerprint: court === 37000 ? 'a'.repeat(64) : 'b'.repeat(64) }),
      confirmAnswers: [failure(409, 'PRICE_CHANGED', ['40000', 'b'.repeat(64)]), confirmedOrder(40000)],
    })
    await user.click(await screen.findByRole('checkbox', { name: /Balls/ }))
    await findTotal(39000)
    court = 38000

    await user.click(await confirmButton())

    expect(await screen.findByRole('status')).toHaveTextContent(
      exactly(
        `The price has changed to ${czk(40000)} in the meantime. Check the summary and confirm the booking again.`,
      ),
    )
    expect(await findTotal(40000)).toBeInTheDocument()
    await user.click(await confirmButton())
    expect(await screen.findByRole('heading', { name: 'Booked' })).toBeInTheDocument()
    expect(confirms.map(({ expectedFingerprint }) => expectedFingerprint)).toEqual(['a'.repeat(64), 'b'.repeat(64)])
  })

  it('asks for the new terms before it confirms and sends the accepted version', async () => {
    const { user, confirms } = renderCheckout({
      order: heldOrder([KURT_2_ID], { termsConsent: { version: 3 } }),
      confirmAnswers: [confirmedOrder(37000)],
    })

    expect(await confirmButton()).toBeDisabled()
    expect(screen.getByText('The terms and conditions have changed since you last agreed to them.')).toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: /new version of the terms and conditions/ }))
    await user.click(await confirmButton())

    expect(await screen.findByRole('heading', { name: 'Booked' })).toBeInTheDocument()
    expect(confirms[0]?.acceptTermsVersion).toBe(3)
  })

  it('refuses a time that has no price before any hold, as the hold itself would', async () => {
    const { holds } = renderCheckout({
      price: unpricedAnswer,
    })

    expect(await screen.findByText('The price list has no price for this slot.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Choose again' })).toBeInTheDocument()
    expect(holds).toEqual([])
  })

  it('moves to the unpriced state when the confirmation finds the price gone, with no old total and no way to confirm', async () => {
    let priced = true
    const { user, confirms } = renderCheckout({
      price: (body) => (priced ? quoteOf(body, { courtMinor: 37000 }) : unpricedAnswer()),
      confirmAnswers: [failure(409, 'PRICE_UNAVAILABLE', ['no_price_list', '2026-11-02', '1080'])],
    })
    expect(await screen.findAllByText(exactly(czk(37000)))).not.toHaveLength(0)
    priced = false

    await user.click(await confirmButton())

    expect(await screen.findByRole('heading', { name: 'This time no longer has a price' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Choose again' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Confirm booking' })).not.toBeInTheDocument()
    expect(screen.queryByText(exactly(czk(37000)))).not.toBeInTheDocument()
    expect(confirms).toHaveLength(1)
  })

  it('moves to the unpriced state when a new choice finds the price gone, with no write', async () => {
    let priced = true
    const { user, confirms } = renderCheckout({
      price: (body) => (priced ? quoteOf(body) : unpricedAnswer()),
    })
    await confirmButton()
    priced = false

    await user.click(await screen.findByRole('checkbox', { name: /Balls/ }))

    expect(
      await screen.findByRole('heading', { name: 'This time no longer has a price' }, { timeout: GLIDE_WAIT_MS }),
    ).toBeInTheDocument()
    expect(screen.getByText('The price list has no price for this slot.')).toBeInTheDocument()
    expect(confirms).toEqual([])
  })

  it('says why when the quote of the current choice fails, holds the button and asks again on request', async () => {
    let failing = false
    const { user, confirms } = renderCheckout({
      price: (body) => (failing ? failure(500, 'INTERNAL') : quoteOf(body)),
    })
    await confirmButton()
    failing = true

    await user.click(await screen.findByRole('checkbox', { name: /Balls/ }))

    const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: GLIDE_WAIT_MS })
    expect(screen.getByRole('status')).toHaveTextContent(/\S/)
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeDisabled()
    failing = false
    await user.click(retry)

    await waitFor(
      () => {
        expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeEnabled()
      },
      { timeout: GLIDE_WAIT_MS },
    )
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(confirms).toEqual([])
  })

  it('takes off an add-on the quote itself refuses, on the press (G17)', async () => {
    const { user, confirms } = renderCheckout({
      price: (body) =>
        (body.courts ?? []).some(({ addOns }) => addOns.some(({ addOnId }) => addOnId === RACKET_ID))
          ? failure(400, 'ADD_ON_NOT_OFFERED')
          : quoteOf(body),
    })
    await user.click(await screen.findByRole('checkbox', { name: /Racket hire/ }))
    await waitFor(
      () => {
        expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeEnabled()
      },
      { timeout: GLIDE_WAIT_MS },
    )
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()

    await user.click(await confirmButton())

    expect(await screen.findByRole('status')).toHaveTextContent('Racket hire is no longer offered.')
    expect(confirms).toEqual([])
  })

  it('drops an add-on that stopped being offered and says so', async () => {
    const { user } = renderCheckout({
      price: (body) => {
        const courts = body.courts ?? []
        const [only] = courts
        return courts.length === 1 && only?.addOns.length === 1 && only.addOns[0]?.addOnId === RACKET_ID
          ? failure(400, 'ADD_ON_NOT_OFFERED')
          : quoteOf(body)
      },
      confirmAnswers: [failure(400, 'ADD_ON_NOT_OFFERED')],
    })
    await user.click(await screen.findByRole('checkbox', { name: /Racket hire/ }))
    await user.click(screen.getByRole('checkbox', { name: /Balls/ }))
    await findTotal(44000)

    await user.click(await confirmButton())

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Racket hire is no longer offered. We removed it; check the price and confirm the booking again.',
    )
    expect(screen.queryByRole('checkbox', { name: /Racket hire/ })).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /Balls/ })).toBeChecked()
  })

  it('shows the hold as run out once its time is over, with the way back to the picker', async () => {
    const courts = [KURT_2_ID, KURT_3_ID]
    const { user } = renderCheckout({
      courts,
      order: heldOrder(courts, { holdExpiresAt: '2026-10-30T15:00:00.000Z' }),
    })

    expect(await screen.findByText('Your time to finish ran out')).toBeInTheDocument()
    expect(screen.getByText('We released the courts.')).toBeInTheDocument()
    expect(screen.getByRole('timer')).toHaveTextContent('0:00')
    expect(screen.queryByRole('button', { name: 'Confirm booking' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Choose again' }))
    expect(await screen.findByText('Picker')).toBeInTheDocument()
  })

  it('turns a confirmation the hold no longer allows into the run-out state', async () => {
    const { user } = renderCheckout({ confirmAnswers: [failure(409, 'HOLD_EXPIRED')] })

    await user.click(await confirmButton())

    expect(await screen.findByText('Your time to finish ran out')).toBeInTheDocument()
  })

  describe('an order no longer held, opened again', () => {
    const notHeldOrder = () => {
      server.use(orderHandler(failure(409, 'BOOKING_NOT_HELD')))
      return checkoutPath(ORDER_ID)
    }

    it('a paid one goes to its confirmation, says it is paid and offers the booking, not the run-out card', async () => {
      const route = notHeldOrder()
      const paid = confirmedOrder(37000)
      server.use(
        myOrderHandler({
          ...paid,
          bookings: paid.bookings.map((booking) => ({ ...booking, status: 'confirmed_paid' as const })),
        }),
      )
      renderCheckout({ route })

      expect(await screen.findByRole('heading', { name: 'Booked' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'My bookings' })).toHaveAttribute('href', '/bookings')
      expect(screen.queryByText('Your time to finish ran out')).not.toBeInTheDocument()
    })

    it('a released one still says the time ran out', async () => {
      const route = notHeldOrder()
      const released = confirmedOrder(37000)
      server.use(
        myOrderHandler({
          ...released,
          bookings: released.bookings.map((booking) => ({ ...booking, status: 'expired' as const })),
        }),
      )
      renderCheckout({ route })

      expect(await screen.findByText('Your time to finish ran out')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Choose again' })).toBeInTheDocument()
    })
  })

  it('shows the error toast when the confirmation fails otherwise', async () => {
    const { user } = renderCheckout({ confirmAnswers: [failure(409, 'BOOKING_BLOCKED_DEBT', ['15000'])] })

    await user.click(await confirmButton())

    expect(
      await screen.findByText('You have an unpaid debt. You can book online again once you pay it at the reception.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeInTheDocument()
  })

  it('releases the order when the customer goes back', async () => {
    const { user, released } = renderCheckout()
    await screen.findByText('Squash · Kurt 2')

    await user.click(screen.getByRole('link', { name: 'Back' }))

    expect(await screen.findByText('Picker')).toBeInTheDocument()
    await waitFor(() => {
      expect(released).toEqual([ORDER_ID])
    })
  })

  it('is no page for a malformed selection', async () => {
    renderCheckout({ route: `${CHECKOUT_START_ROUTE}?activity=nope` })

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })

  describe('leaving without confirming (review HIGH 1)', () => {
    it('gives the courts back when the page goes away, as the back button does', async () => {
      server.use(orderHandler(heldOrder()))
      const { released, unmount } = renderCheckout({ route: checkoutPath(ORDER_ID) })
      await confirmButton()
      unmount()
      await waitFor(() => {
        expect(released).toEqual([ORDER_ID])
      })
    })

    it('asks for a deferred release, keepalive with the bearer, when the page goes away', async () => {
      server.use(orderHandler(heldOrder()))
      const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }))
      renderCheckout({ route: checkoutPath(ORDER_ID) })
      await confirmButton()
      window.dispatchEvent(new Event('pagehide'))
      expect(send).toHaveBeenCalledWith(
        `http://localhost/api/bookings/orders/${ORDER_ID}/hold/deferred-release`,
        expect.objectContaining({
          method: 'POST',
          keepalive: true,
          headers: { Authorization: 'Bearer test-access-token' },
        }),
      )
    })

    it('reads the order again when the page returns from the back/forward cache', async () => {
      let reads = 0
      server.use(
        http.get(`*/bookings/orders/${ORDER_ID}`, () => {
          reads += 1
          return HttpResponse.json(heldOrder())
        }),
      )
      renderCheckout({ route: checkoutPath(ORDER_ID) })
      await confirmButton()
      expect(reads).toBe(1)
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }))
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
      await waitFor(() => {
        expect(reads).toBe(2)
      })
    })
  })
})
