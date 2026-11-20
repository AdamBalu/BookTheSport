import { Route, Routes } from 'react-router'
import { vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { BOOK_ROUTE, CHECKOUT_ROUTE, PAYMENT_RETURN_ROUTE } from 'src/app/routes'
import { sendOnLeave } from 'src/common/http'
import { jihCentre } from 'src/test/fixtures/centre-context'
import {
  confirmHandler,
  heldOrder,
  KURT_2_ID,
  ORDER_ID,
  orderHandler,
  priceHandler,
  RACKET_ID,
  releaseHandler,
  selection,
} from 'src/test/mocks/checkout.mock'
import { cardsQuote, MULTISPORT } from 'src/test/mocks/checkoutCards.mock'
import {
  cancelHandler,
  GATEWAY_URL,
  myPayment,
  myPaymentHandler,
  payHandler,
  PAYMENT_ID,
  quoteWith,
} from 'src/test/mocks/payments.mock'
import { failure } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { leavePage } from 'src/utils/leavePage'
import { formatMoney } from 'src/utils/money'

import { checkoutPath } from './checkout.selection'
import { CheckoutView } from './CheckoutView'

import type {
  BookingPriceDto,
  BookingPriceRequestDto,
  CentreContextDto,
  HeldOrderDto,
  PayOrderDto,
  RemainderMethod,
} from 'src/api/model'

vi.mock('src/utils/leavePage', () => ({ leavePage: vi.fn() }))
vi.mock('src/common/http', async () => ({
  ...(await vi.importActual('src/common/http')),
  sendOnLeave: vi.fn(),
}))

const czk = (minor: number) => formatMoney(minor, 'CZK', 'en')
const CARD = 'Card or transfer'
const AT_DESK = 'At the reception on arrival'
const GOOGLE_AGENT = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36'

type Scenario = {
  methods?: RemainderMethod[]
  order?: HeldOrderDto | Response
  answers?: Response[]
  price?: (body: BookingPriceRequestDto) => BookingPriceDto
  centre?: CentreContextDto
}

const quoted = (methods: RemainderMethod[]) => quoteWith(methods)({ courts: [{ resourceId: KURT_2_ID, addOns: [] }] })

// One MultiSport card leaves half the court, which the customer may pay online or at the desk (BEN-2).
const cardsOnlineQuote = (body: BookingPriceRequestDto): BookingPriceDto => {
  const figures = { 1: { coveredMinor: 18500, remainderMinor: 18500, courts: [] } }
  const quote = cardsQuote({ offers: [MULTISPORT], figures })(body)
  return { ...quote, checkout: quote.checkout && { ...quote.checkout, remainderMethods: ['gateway', 'pay_later'] } }
}
const cardsOnlineOrder = () =>
  heldOrder(undefined, {
    price: cardsOnlineQuote({ ...selection(), courts: [{ resourceId: KURT_2_ID, addOns: [] }] }),
  })

const renderCheckout = ({ methods = ['gateway', 'pay_later'], order, answers, price, centre }: Scenario = {}) => {
  const pays: PayOrderDto[] = []
  const released: string[] = []
  server.use(
    priceHandler([], price ?? quoteWith(methods)),
    orderHandler(order ?? heldOrder(undefined, { price: quoted(methods) })),
    payHandler(pays, answers),
    confirmHandler([], []),
    releaseHandler(released),
  )
  const user = userEvent.setup()
  const view = renderWithProviders(
    <Routes>
      <Route path={CHECKOUT_ROUTE} element={<CheckoutView />} />
      <Route path={PAYMENT_RETURN_ROUTE} element={<p>Return page</p>} />
      <Route path={`${BOOK_ROUTE}/:activityId`} element={<p>Picker</p>} />
    </Routes>,
    { route: checkoutPath(ORDER_ID), centre },
  )
  return { user, pays, released, unmount: view.unmount }
}

const payButton = (minor = 37000) => screen.findByRole('button', { name: `Pay ${czk(minor)}` })
const flush = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0)
  })

describe('CheckoutView, paying online', () => {
  beforeEach(() => {
    vi.mocked(leavePage).mockClear()
    vi.mocked(sendOnLeave).mockClear()
    window.localStorage.clear()
  })
  afterEach(async () => {
    cleanup()
    vi.restoreAllMocks()
    Reflect.deleteProperty(window, 'ApplePaySession')
    await flush()
  })

  it('offers the card and the desk as the quote says, with no wallet on this device', async () => {
    renderCheckout()

    expect(await screen.findByRole('radio', { name: new RegExp(CARD) })).toBeChecked()
    expect(screen.getByRole('radio', { name: AT_DESK })).not.toBeChecked()
    expect(screen.queryByRole('radio', { name: /Google Pay|Apple Pay/ })).not.toBeInTheDocument()
    expect(await payButton()).toBeInTheDocument()
    expect(screen.getByText("You enter your card details on the payment gateway's secure page.")).toBeInTheDocument()
  })

  it('names the payment simulated where the centre has a test gateway, and still goes to the gateway', async () => {
    const { user, pays } = renderCheckout({ centre: { ...jihCentre, paymentsTestMode: true } })

    await user.click(await screen.findByRole('button', { name: `Simulate payment ${czk(37000)}` }))

    expect(screen.getByText('Test payment — nothing is charged and no card is needed.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: `Pay ${czk(37000)}` })).not.toBeInTheDocument()
    await waitFor(() => {
      expect(leavePage).toHaveBeenCalledWith(GATEWAY_URL)
    })
    expect(pays).toHaveLength(1)
  })

  it('offers only the desk where the quote has no gateway', async () => {
    renderCheckout({ methods: ['pay_later'] })

    expect(await screen.findByRole('radio', { name: AT_DESK })).toBeChecked()
    expect(screen.queryByRole('radio', { name: new RegExp(CARD) })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeInTheDocument()
  })

  it('preselects Google Pay on an Android or Chrome device and sends its channel', async () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(GOOGLE_AGENT)
    const { user, pays } = renderCheckout({ methods: ['gateway'] })

    expect(await screen.findByRole('radio', { name: /Google Pay/ })).toBeChecked()
    await user.click(await payButton())

    await waitFor(() => {
      expect(pays).toHaveLength(1)
    })
    expect(pays[0]?.channel).toBe('google_pay')
  })

  it('puts Apple Pay in its place where Safari can pay with it', async () => {
    Object.assign(window, { ApplePaySession: { canMakePayments: () => true } })
    renderCheckout({ methods: ['gateway'] })

    expect(await screen.findByRole('radio', { name: /Apple Pay/ })).toBeChecked()
    expect(screen.queryByRole('radio', { name: /Google Pay/ })).not.toBeInTheDocument()
  })

  it('follows the desk tile with the button and the caption', async () => {
    const { user } = renderCheckout()

    await payButton()
    await user.click(screen.getByRole('radio', { name: AT_DESK }))

    expect(await screen.findByRole('button', { name: 'Confirm booking' })).toBeInTheDocument()
    expect(screen.getByText('You pay at the reception on arrival.')).toBeInTheDocument()
  })

  it('starts the payment and goes to the gateway, with no release on either way of leaving', async () => {
    const { user, pays, released, unmount } = renderCheckout()

    await user.click(await payButton())

    await waitFor(() => {
      expect(leavePage).toHaveBeenCalledWith(GATEWAY_URL)
    })
    expect(pays[0]?.channel).toBe('all')
    fireEvent(window, new PageTransitionEvent('pagehide'))
    expect(sendOnLeave).not.toHaveBeenCalled()
    unmount()
    await flush()
    expect(released).toEqual([])
  })

  it('holds "Pay" while the sum is being refreshed, so it never goes out on the old figure', async () => {
    const user = userEvent.setup()
    const { pays } = renderCheckout()
    const shown = `Pay ${czk(37000)}`
    await waitFor(() => {
      expect(screen.getByRole('button', { name: shown })).toBeEnabled()
    })
    let answerQuote: () => void = () => undefined
    const asked: BookingPriceRequestDto[] = []
    server.use(
      priceHandler(
        asked,
        quoteWith(['gateway', 'pay_later']),
        new Promise<void>((resolve) => {
          answerQuote = resolve
        }),
      ),
    )

    await user.click(screen.getByRole('checkbox', { name: /Racket/ }))

    expect(screen.getByRole('button', { name: shown })).toBeDisabled()
    await waitFor(() => {
      expect(asked).toHaveLength(1)
    })
    expect(screen.getByRole('button', { name: shown })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: shown }))
    expect(pays).toHaveLength(0)

    answerQuote()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Pay / })).not.toHaveAccessibleName(shown)
    })
    expect(screen.getByRole('button', { name: /^Pay / })).toBeEnabled()
  })

  it('still releases on leaving before any payment started', async () => {
    const { unmount, released } = renderCheckout()

    await payButton()
    fireEvent(window, new PageTransitionEvent('pagehide'))
    expect(sendOnLeave).toHaveBeenCalledWith('POST', `/bookings/orders/${ORDER_ID}/hold/deferred-release`)
    unmount()
    await waitFor(() => {
      expect(released).toEqual([ORDER_ID])
    })
  })

  it('keeps the method, the card count and the add-ons across the redirect', async () => {
    const first = renderCheckout({ order: cardsOnlineOrder(), price: cardsOnlineQuote })

    await first.user.click(await screen.findByRole('radio', { name: /MultiSport/ }))
    await first.user.click(await screen.findByRole('checkbox', { name: /Racket hire/ }))
    await first.user.click(await payButton(18500))
    await waitFor(() => {
      expect(leavePage).toHaveBeenCalled()
    })
    expect(first.pays[0]?.benefitCards).toMatchObject({ providerId: MULTISPORT.providerId, cards: 1 })
    expect(first.pays[0]?.addOns).toEqual([{ bookingId: heldOrder().bookings[0]?.id, addOnId: RACKET_ID, quantity: 1 }])
    first.unmount()
    await flush()

    renderCheckout({ order: cardsOnlineOrder(), price: cardsOnlineQuote })

    expect(await screen.findByRole('radio', { name: /MultiSport/ })).toBeChecked()
    expect(await screen.findByText('1 card')).toBeInTheDocument()
    expect(await screen.findByRole('radio', { name: new RegExp(CARD) })).toBeChecked()
    expect(await payButton(18500)).toBeInTheDocument()
  })

  it("does not take another order's choice", async () => {
    window.localStorage.setItem(
      'bts-checkout-choice',
      JSON.stringify({ orderId: 'other', method: 'pay_later', cards: null, addOns: {} }),
    )
    renderCheckout()

    expect(await screen.findByRole('radio', { name: new RegExp(CARD) })).toBeChecked()
  })

  it('offers the desk beside the online tiles for what the cards leave, and pays it online', async () => {
    const { user, pays } = renderCheckout({ order: cardsOnlineOrder(), price: cardsOnlineQuote })

    await user.click(await screen.findByRole('radio', { name: /MultiSport/ }))

    expect(await screen.findByRole('radiogroup', { name: `Left to pay ${czk(18500)}` })).toBeInTheDocument()
    expect(screen.getAllByRole('radio', { name: /MultiSport/ })).toHaveLength(1)
    await user.click(await payButton(18500))
    await waitFor(() => {
      expect(pays).toHaveLength(1)
    })
    expect(pays[0]?.benefitCards?.expectedRemainderMinor).toBe(18500)
  })

  it('takes the cards off with a second tap on their tile, back to the ordinary tiles', async () => {
    const { user } = renderCheckout({ order: cardsOnlineOrder(), price: cardsOnlineQuote })

    await user.click(await screen.findByRole('radio', { name: /MultiSport/ }))
    expect(await screen.findByText('How many cards will you bring?')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /MultiSport/ })).toBeChecked()

    await user.click(screen.getByRole('radio', { name: /MultiSport/ }))

    expect(screen.queryByText('How many cards will you bring?')).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /MultiSport/ })).not.toBeChecked()
    expect(screen.getByRole('radio', { name: new RegExp(CARD) })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /At the reception/ })).toBeInTheDocument()
  })

  it('takes the cards off with "No card" too', async () => {
    const { user } = renderCheckout({ order: cardsOnlineOrder(), price: cardsOnlineQuote })

    await user.click(await screen.findByRole('radio', { name: /MultiSport/ }))
    await user.click(await screen.findByRole('button', { name: 'No card' }))

    expect(screen.queryByText('How many cards will you bring?')).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /MultiSport/ })).not.toBeChecked()
    expect(screen.getByRole('radio', { name: new RegExp(CARD) })).toBeInTheDocument()
  })

  it('resumes a live payment on a reload: the choices are gone, and neither way of leaving releases', async () => {
    server.use(myPaymentHandler(myPayment()))
    const order = heldOrder(undefined, {
      pendingPayment: { paymentId: PAYMENT_ID, redirectUrl: GATEWAY_URL, creditDrawMinor: 0 },
    })
    const { user, released, unmount } = renderCheckout({ order })

    expect(await screen.findByText('A payment is already in progress')).toBeInTheDocument()
    expect(await screen.findByText(/finish the CZK.370 payment/)).toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Continue the payment' }))
    expect(leavePage).toHaveBeenCalledWith(GATEWAY_URL)
    fireEvent(window, new PageTransitionEvent('pagehide'))
    expect(sendOnLeave).not.toHaveBeenCalled()
    unmount()
    await flush()
    expect(released).toEqual([])
  })

  it('does not release when the customer goes back from a live payment', async () => {
    server.use(myPaymentHandler(myPayment()))
    const order = heldOrder(undefined, {
      pendingPayment: { paymentId: PAYMENT_ID, redirectUrl: GATEWAY_URL, creditDrawMinor: 0 },
    })
    const { user, released } = renderCheckout({ order })

    await screen.findByText('A payment is already in progress')
    await user.click(screen.getByRole('link', { name: 'Back' }))

    expect(await screen.findByText('Picker')).toBeInTheDocument()
    await flush()
    expect(released).toEqual([])
  })

  it('cancels a live payment and opens the checkout again with the new countdown', async () => {
    const calls: string[] = []
    server.use(
      myPaymentHandler(myPayment()),
      cancelHandler(myPayment({ status: 'cancelled', outcome: 'cancelled' }), calls),
    )
    const live = heldOrder(undefined, {
      price: quoted(['gateway', 'pay_later']),
      pendingPayment: { paymentId: PAYMENT_ID, redirectUrl: GATEWAY_URL, creditDrawMinor: 0 },
    })
    const { user } = renderCheckout({ order: live })

    await screen.findByText('A payment is already in progress')
    server.use(
      orderHandler(
        heldOrder(undefined, {
          price: quoted(['gateway', 'pay_later']),
          holdExpiresAt: '2026-10-30T15:10:00.000Z',
        }),
      ),
    )
    await user.click(screen.getByRole('button', { name: 'Cancel the payment' }))

    expect(calls).toEqual([PAYMENT_ID])
    expect(await payButton()).toBeInTheDocument()
    expect(screen.getByRole('timer')).toHaveTextContent('10:00')
  })

  it('sends a cancel that turned out paid to the return page', async () => {
    server.use(myPaymentHandler(myPayment()), cancelHandler(myPayment({ status: 'paid', outcome: 'paid' })))
    const order = heldOrder(undefined, {
      pendingPayment: { paymentId: PAYMENT_ID, redirectUrl: GATEWAY_URL, creditDrawMinor: 0 },
    })
    const { user } = renderCheckout({ order })

    await user.click(await screen.findByRole('button', { name: 'Cancel the payment' }))

    expect(await screen.findByText('Return page')).toBeInTheDocument()
  })

  it('keeps the choice and the button when the gateway is unavailable', async () => {
    const { user, pays } = renderCheckout({ answers: [failure(502, 'GATEWAY_UNAVAILABLE')] })

    await user.click(await payButton())

    expect(
      await screen.findByText(/The payment gateway isn't answering right now\. Try again, or choose/),
    ).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: new RegExp(CARD) })).toBeChecked()
    expect(leavePage).not.toHaveBeenCalled()
    await user.click(await payButton())
    await waitFor(() => {
      expect(pays).toHaveLength(2)
    })
  })

  it('turns the online tiles off and chooses the desk once the attempts are used up', async () => {
    const { user } = renderCheckout({ answers: [failure(409, 'PAYMENT_ATTEMPTS_EXCEEDED')] })

    await user.click(await payButton())

    expect(
      await screen.findByText(/attempts for this booking are used up\. You can pay at reception/),
    ).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: new RegExp(CARD) })).toBeDisabled()
    expect(screen.getByRole('radio', { name: AT_DESK })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeInTheDocument()
  })

  it('offers a new selection when the attempts are used up and there is no desk', async () => {
    const { user } = renderCheckout({ methods: ['gateway'], answers: [failure(409, 'PAYMENT_ATTEMPTS_EXCEEDED')] })

    await user.click(await payButton())

    expect(await screen.findByRole('link', { name: 'Choose a time again' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Pay|Confirm/ })).not.toBeInTheDocument()
  })

  it('reads the live payment when another tab has started one', async () => {
    server.use(myPaymentHandler(myPayment()))
    const { user } = renderCheckout({ answers: [failure(409, 'PAYMENT_IN_PROGRESS')] })

    await payButton()
    server.use(
      orderHandler(
        heldOrder(undefined, {
          pendingPayment: { paymentId: PAYMENT_ID, redirectUrl: GATEWAY_URL, creditDrawMinor: 0 },
        }),
      ),
    )
    await user.click(await payButton())

    expect(await screen.findByText('A payment is already in progress')).toBeInTheDocument()
  })
})
