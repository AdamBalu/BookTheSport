import { Route, Routes } from 'react-router'
import { vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { BOOK_ROUTE, BOOKING_CONFIRMED_ROUTE, CHECKOUT_ROUTE, PAYMENT_RETURN_ROUTE } from 'src/app/routes'
import { sendOnLeave } from 'src/common/http'
import {
  confirmedOrder,
  confirmHandler,
  heldOrder,
  KURT_2_ID,
  ORDER_ID,
  orderHandler,
  priceHandler,
  releaseHandler,
  selection,
} from 'src/test/mocks/checkout.mock'
import {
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
  BookingCheckoutCreditDto,
  BookingPriceDto,
  BookingPriceRequestDto,
  ConfirmOrderDto,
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
const plain = (minor: number) => czk(minor).replace(/\s/g, ' ')
const CARD = 'Card or transfer'
const AT_DESK = 'At the reception on arrival'
const PRICE = 37000

const creditOf = (change: Partial<BookingCheckoutCreditDto>): BookingCheckoutCreditDto => ({
  balanceMinor: 124000,
  spendableMinor: 124000,
  depositMinor: null,
  drawMinor: PRICE,
  remainderMethodsWithoutCredit: ['gateway', 'pay_later'],
  ...change,
})

type Offer = { credit: BookingCheckoutCreditDto | null; methods: RemainderMethod[] }

// The quote as the api answers it: `remainderMethods` with the tile on, the other list inside `credit`.
const WHOLE: Offer = { credit: creditOf({}), methods: ['credit', 'pay_later'] }
const PART: Offer = {
  credit: creditOf({ balanceMinor: 24000, spendableMinor: 24000, drawMinor: 24000 }),
  methods: ['gateway', 'pay_later'],
}

const quoteOf =
  ({ credit, methods }: Offer) =>
  (body: BookingPriceRequestDto): BookingPriceDto => {
    const quote = quoteWith(methods)(body)
    return { ...quote, checkout: quote.checkout && { ...quote.checkout, credit } }
  }

const heldFor = (offer: Offer, change: Partial<HeldOrderDto> = {}) =>
  heldOrder(undefined, {
    price: quoteOf(offer)({ ...selection(), courts: [{ resourceId: KURT_2_ID, addOns: [] }] }),
    ...change,
  })

const renderCheckout = (
  offer: Offer,
  {
    payAnswers,
    confirmAnswers,
    quotes,
  }: { payAnswers?: Response[]; confirmAnswers?: Response[]; quotes?: Offer[] } = {},
) => {
  const pays: PayOrderDto[] = []
  const confirms: ConfirmOrderDto[] = []
  const released: string[] = []
  server.use(
    priceHandler([], (body) => quoteOf(quotes?.shift() ?? offer)(body)),
    orderHandler(heldFor(offer)),
    payHandler(pays, payAnswers),
    confirmHandler(confirms, confirmAnswers ?? [confirmedOrder(PRICE)]),
    releaseHandler(released),
  )
  const view = renderWithProviders(
    <Routes>
      <Route path={CHECKOUT_ROUTE} element={<CheckoutView />} />
      <Route path={BOOKING_CONFIRMED_ROUTE} element={<p>Confirmed page</p>} />
      <Route path={PAYMENT_RETURN_ROUTE} element={<p>Return page</p>} />
      <Route path={`${BOOK_ROUTE}/:activityId`} element={<p>Picker</p>} />
    </Routes>,
    { route: checkoutPath(ORDER_ID) },
  )
  return { user: userEvent.setup(), pays, confirms, released, unmount: view.unmount }
}

const tile = (name = /^Credit/) => screen.findByRole('checkbox', { name })

const flush = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0)
  })

describe('CheckoutView, paying with credit', () => {
  beforeEach(() => {
    vi.mocked(leavePage).mockClear()
    vi.mocked(sendOnLeave).mockClear()
    window.localStorage.clear()
  })
  afterEach(async () => {
    cleanup()
    await flush()
  })

  it('shows no tile where the quote offers no credit', async () => {
    renderCheckout({ credit: null, methods: ['gateway', 'pay_later'] })

    expect(await screen.findByRole('radio', { name: new RegExp(CARD) })).toBeChecked()
    expect(screen.queryByRole('checkbox', { name: /^Credit/ })).not.toBeInTheDocument()
  })

  it('credit covers everything: the figures are the quote’s, no other method, and the button says so', async () => {
    const { user, confirms, pays } = renderCheckout(WHOLE)

    const creditTile = await tile()
    expect(creditTile).toBeChecked()
    expect(creditTile).toHaveAccessibleName(new RegExp(`balance ${czk(124000)}`))
    expect(screen.getByText(`Uses ${plain(PRICE)}`)).toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: `Pay with credit ${czk(PRICE)}` }))

    await waitFor(() => {
      expect(confirms).toHaveLength(1)
    })
    expect(confirms[0]).toMatchObject({ remainder: 'credit', credit: { expectedMinor: PRICE } })
    expect(pays).toEqual([])
    expect(await screen.findByText('Confirmed page')).toBeInTheDocument()
  })

  it('the tile off brings back the methods, and nothing is drawn', async () => {
    const { user, pays } = renderCheckout(WHOLE)

    await user.click(await tile())

    expect(await screen.findByRole('radio', { name: new RegExp(CARD) })).toBeChecked()
    expect(screen.getByRole('radio', { name: AT_DESK })).toBeInTheDocument()
    expect(screen.queryByText(`Uses ${plain(PRICE)}`)).not.toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: `Pay ${czk(PRICE)}` }))

    await waitFor(() => {
      expect(pays).toHaveLength(1)
    })
    expect(pays[0]).not.toHaveProperty('credit')
  })

  it('credit + card: the methods stay beneath, the rest closes the summary, and it starts with the figure shown', async () => {
    const { user, pays } = renderCheckout(PART)

    expect(await screen.findByText(`Uses ${plain(24000)}`)).toBeInTheDocument()
    expect(await screen.findByRole('radio', { name: new RegExp(CARD) })).toBeChecked()
    expect(screen.getByText('From credit')).toBeInTheDocument()
    expect(screen.getByText(`−${plain(24000)}`)).toBeInTheDocument()
    expect(screen.getByText('Left to pay')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: `Pay ${czk(13000)}` }))

    await waitFor(() => {
      expect(leavePage).toHaveBeenCalledWith(GATEWAY_URL)
    })
    expect(pays[0]).toMatchObject({ channel: 'all', credit: { expectedMinor: 24000 } })
  })

  it('leaving for the gateway with credit reserved releases nothing, on either way of leaving', async () => {
    const { user, released, unmount } = renderCheckout(PART)

    await user.click(await screen.findByRole('button', { name: `Pay ${czk(13000)}` }))

    await waitFor(() => {
      expect(leavePage).toHaveBeenCalledWith(GATEWAY_URL)
    })
    fireEvent(window, new PageTransitionEvent('pagehide'))
    expect(sendOnLeave).not.toHaveBeenCalled()
    unmount()
    await flush()
    expect(released).toEqual([])
  })

  it('back from the gateway the tile is as it was left', async () => {
    const first = renderCheckout(PART)
    await first.user.click(await tile())
    await first.user.click(await screen.findByRole('button', { name: `Pay ${czk(PRICE)}` }))
    await waitFor(() => {
      expect(leavePage).toHaveBeenCalled()
    })
    first.unmount()
    await flush()

    renderCheckout(PART)

    expect(await tile()).not.toBeChecked()
  })

  it('credit + desk: the button confirms, the rest is at the reception', async () => {
    const { user, confirms } = renderCheckout(PART)

    await user.click(await screen.findByRole('radio', { name: AT_DESK }))
    expect(await screen.findByText('You pay the rest at the reception on arrival.')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Confirm booking' }))

    await waitFor(() => {
      expect(confirms).toHaveLength(1)
    })
    expect(confirms[0]).toMatchObject({ remainder: 'pay_later', credit: { expectedMinor: 24000 } })
  })

  it('the limit: the tile shows what can be spent and that the deposit stays', async () => {
    renderCheckout({
      credit: creditOf({ balanceMinor: 50000, spendableMinor: 30000, depositMinor: 20000, drawMinor: 30000 }),
      methods: ['gateway', 'pay_later'],
    })

    expect(await tile(new RegExp(`available ${czk(30000)}`))).toBeChecked()
    expect(
      screen.getByText(`Uses ${plain(30000)} · A deposit of ${plain(20000)} stays on your credit`),
    ).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: `Pay ${czk(7000)}` })).toBeInTheDocument()
  })

  it('during a reservation: names what can be spent, not the balance', async () => {
    renderCheckout({
      credit: creditOf({ balanceMinor: 50000, spendableMinor: 20000, drawMinor: 20000 }),
      methods: ['gateway', 'pay_later'],
    })

    expect(await tile(new RegExp(`available ${czk(20000)}`))).toBeEnabled()
    expect(screen.queryByText(new RegExp(`balance ${czk(50000)}`))).not.toBeInTheDocument()
  })

  it('all of it held by a live payment: the tile is off and says why', async () => {
    renderCheckout({
      credit: creditOf({ balanceMinor: 50000, spendableMinor: 0, drawMinor: 0 }),
      methods: ['gateway', 'pay_later'],
    })

    expect(await tile(new RegExp(`available ${czk(0)}`))).toBeDisabled()
    expect(screen.getByText(`We use ${plain(50000)} of credit once the payment goes through.`)).toBeInTheDocument()
  })

  it('a balance at the deposit: nothing to spend, the tile cannot be chosen', async () => {
    renderCheckout({
      credit: creditOf({ balanceMinor: 100000, spendableMinor: 0, depositMinor: 100000, drawMinor: 0 }),
      methods: ['gateway', 'pay_later'],
    })

    const creditTile = await tile(new RegExp(`available ${czk(0)}`))
    expect(creditTile).toBeDisabled()
    expect(creditTile).not.toBeChecked()
    expect(screen.getByText(`A deposit of ${plain(100000)} stays on your credit`)).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: `Pay ${czk(PRICE)}` })).toBeInTheDocument()
  })

  it('with no other way to pay the tile stays on', async () => {
    const { user } = renderCheckout({
      credit: creditOf({ remainderMethodsWithoutCredit: [] }),
      methods: ['credit'],
    })

    await user.click(await tile())

    expect(await tile()).toBeChecked()
    expect(await screen.findByRole('button', { name: `Pay with credit ${czk(PRICE)}` })).toBeInTheDocument()
  })

  it('a part credit cannot cover and nothing can take: says so, and the button stays off', async () => {
    renderCheckout({ credit: creditOf({ balanceMinor: 24000, spendableMinor: 24000, drawMinor: 24000 }), methods: [] })

    expect(await screen.findByText(/The remaining .* can't be paid right now/)).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Confirm booking' })).toBeDisabled()
  })

  it('CREDIT_CHANGED: the figure reloads, nothing else moves, and the customer confirms again', async () => {
    const changed: Offer = {
      credit: creditOf({ balanceMinor: 12000, spendableMinor: 12000, drawMinor: 12000 }),
      methods: ['gateway', 'pay_later'],
    }
    const { user, pays } = renderCheckout(PART, {
      payAnswers: [failure(409, 'CREDIT_CHANGED', ['12000'])],
      quotes: [PART, changed],
    })

    await user.click(await screen.findByRole('button', { name: `Pay ${czk(13000)}` }))

    expect(await screen.findByText('The credit balance has changed. Check the amount.')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: `Pay ${czk(25000)}` })).toBeInTheDocument()
    expect(screen.getByText(`Uses ${plain(12000)}`)).toBeInTheDocument()
    expect(leavePage).not.toHaveBeenCalled()
    expect(pays).toHaveLength(1)
  })

  it('resume: the live payment says what it will draw, and neither way of leaving releases', async () => {
    const held = heldFor(PART, {
      pendingPayment: { paymentId: PAYMENT_ID, redirectUrl: GATEWAY_URL, creditDrawMinor: 24000 },
    })
    const released: string[] = []
    server.use(
      orderHandler(held),
      myPaymentHandler(myPayment({ amountMinor: 13000, heldOrderId: ORDER_ID })),
      releaseHandler(released),
    )
    const { unmount } = renderWithProviders(
      <Routes>
        <Route path={CHECKOUT_ROUTE} element={<CheckoutView />} />
      </Routes>,
      { route: checkoutPath(ORDER_ID) },
    )

    expect(
      await screen.findByText(
        new RegExp(`${plain(13000)} .*We use ${plain(24000)} of credit once the payment goes through\\.`),
      ),
    ).toBeInTheDocument()
    expect(await screen.findByText('From credit')).toBeInTheDocument()
    expect(screen.getByText(`−${plain(24000)}`)).toBeInTheDocument()
    expect(screen.getByText('Left to pay')).toBeInTheDocument()
    fireEvent(window, new PageTransitionEvent('pagehide'))
    expect(sendOnLeave).not.toHaveBeenCalled()
    unmount()
    await flush()
    expect(released).toEqual([])
  })
})
