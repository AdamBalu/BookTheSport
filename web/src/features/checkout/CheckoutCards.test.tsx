import { Route, Routes } from 'react-router'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { BOOK_ROUTE, BOOKING_CONFIRMED_ROUTE, CHECKOUT_ROUTE, CHECKOUT_START_ROUTE } from 'src/app/routes'
import { exactly } from 'src/test/exactly'
import {
  confirmedOrder,
  confirmHandler,
  heldOrder,
  holdHandler,
  KURT_2_ID,
  KURT_3_ID,
  ORDER_ID,
  orderHandler,
  priceHandler,
  quoteOf,
  releaseHandler,
  selection,
} from 'src/test/mocks/checkout.mock'
import { cardsOrder, cardsQuote, gatedPriceHandler, MULTISPORT, STUDENT } from 'src/test/mocks/checkoutCards.mock'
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
  HeldOrderDto,
  MyOrderDto,
} from 'src/api/model'

const czk = (minor: number) => formatMoney(minor, 'CZK', 'en')
const WAIT = { timeout: 3000 }
const ONE_CARD = { ...MULTISPORT, minutesPerCard: 60, maxCards: 1 }
const THREE_CARDS = {
  offers: [{ ...MULTISPORT, maxCards: 3 }],
  figures: {
    1: { coveredMinor: 12300, remainderMinor: 24700, courts: [] },
    2: { coveredMinor: 24600, remainderMinor: 12400, courts: [] },
    3: { coveredMinor: 37000, remainderMinor: 0, courts: [] },
  },
}

type Scenario = {
  order?: HeldOrderDto
  price?: (body: BookingPriceRequestDto) => BookingPriceDto | Response
  confirmAnswers?: (MyOrderDto | Response)[]
}

const renderOrder = ({ order = cardsOrder(), price = cardsQuote(), confirmAnswers = [] }: Scenario = {}) => {
  const prices: BookingPriceRequestDto[] = []
  const confirms: ConfirmOrderDto[] = []
  server.use(
    priceHandler(prices, price),
    orderHandler(order),
    confirmHandler(confirms, confirmAnswers),
    releaseHandler([]),
  )
  renderWithProviders(
    <Routes>
      <Route path={CHECKOUT_ROUTE} element={<CheckoutView />} />
      <Route path={BOOKING_CONFIRMED_ROUTE} element={<ConfirmedView />} />
      <Route path={`${BOOK_ROUTE}/:activityId`} element={<p>Picker</p>} />
    </Routes>,
    { route: checkoutPath(ORDER_ID) },
  )
  return { user: userEvent.setup(), prices, confirms }
}

const confirmButton = () => screen.findByRole('button', { name: 'Confirm booking' })
const pickCards = async (user: ReturnType<typeof userEvent.setup>, name: string | RegExp = /MultiSport/) => {
  await user.click(await screen.findByRole('radio', { name }))
}
const figure = (minor: number) => screen.findByText(exactly(czk(minor)), undefined, WAIT)
const enabledConfirm = () =>
  waitFor(async () => {
    expect(await confirmButton()).toBeEnabled()
  }, WAIT)

describe('Checkout with benefit cards', () => {
  afterEach(async () => {
    cleanup()
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
  })

  it('offers the card beside the reception and shows only what the quote answers (G-B3)', async () => {
    const { user, confirms } = renderOrder({ confirmAnswers: [confirmedOrder(37000)] })

    expect(await screen.findByRole('radio', { name: 'At the reception on arrival' })).toBeChecked()
    expect(screen.getByRole('radio', { name: /MultiSport.*1 card covers 30 min/ })).not.toBeChecked()
    expect(screen.queryByText('How many cards will you bring?')).not.toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /credit/i })).not.toBeInTheDocument()

    await pickCards(user)

    expect(await screen.findByText('1 card')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'No card' })).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'At the reception on arrival' })).not.toBeChecked()
    expect(await screen.findByText('MultiSport covers', undefined, WAIT)).toBeInTheDocument()
    expect(screen.getByText(exactly(`−${czk(12300)}`))).toBeInTheDocument()
    expect(screen.getByText('To pay')).toBeInTheDocument()
    expect(await figure(24700)).toBeInTheDocument()
    expect(
      screen.getByText(exactly(`You pay the remaining ${czk(24700)} at the reception on arrival.`)),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Show the cards and your ID at the reception. If you bring fewer, you pay the difference there.',
      ),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'More cards' }))

    expect(await screen.findByText(exactly(`−${czk(37000)}`), undefined, WAIT)).toBeInTheDocument()
    expect(await figure(0)).toBeInTheDocument()
    expect(screen.getByText('Nothing left to pay. Show the cards at the reception.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Fewer cards' }))

    expect(await figure(24700)).toBeInTheDocument()
    await enabledConfirm()
    await user.click(await confirmButton())
    await waitFor(() => {
      expect(confirms).toHaveLength(1)
    })
    expect(confirms[0]?.remainder).toBe('pay_later')
    expect(confirms[0]?.benefitCards).toEqual({
      providerId: MULTISPORT.providerId,
      cards: 1,
      expectedRemainderMinor: 24700,
    })
  })

  it('starts at one card and keeps the stepper between 1 and the maximum', async () => {
    const { user, prices } = renderOrder()
    await pickCards(user)

    expect(await screen.findByText('1 card')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fewer cards' })).toBeDisabled()
    await waitFor(() => {
      expect(prices.at(-1)?.benefitCards).toEqual({ providerId: MULTISPORT.providerId, cards: 1 })
    }, WAIT)
    await user.click(screen.getByRole('button', { name: 'More cards' }))

    expect(await screen.findByText('2 cards')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More cards' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Fewer cards' })).toBeEnabled()
  })

  it('goes back to the total when the reception is picked again', async () => {
    const { user, prices, confirms } = renderOrder({ confirmAnswers: [confirmedOrder(37000)] })
    await pickCards(user)
    expect(await screen.findByText('MultiSport covers', undefined, WAIT)).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'At the reception on arrival' }))

    expect(screen.queryByText('How many cards will you bring?')).not.toBeInTheDocument()
    expect(screen.getByText('Total')).toBeInTheDocument()
    expect(screen.getByText('You pay at the reception on arrival.')).toBeInTheDocument()
    await waitFor(async () => {
      expect(await confirmButton()).toBeEnabled()
    })
    await user.click(await confirmButton())
    await waitFor(() => {
      expect(confirms).toHaveLength(1)
    })
    expect(confirms[0]).not.toHaveProperty('benefitCards')
    expect(prices.every((body) => body.courts?.length === 1)).toBe(true)
  })

  it('shows and sends the figures of the last count when quick taps are answered out of order', async () => {
    const gates: Record<number, () => void> = {}
    const opened1 = new Promise<void>((resolve) => {
      gates[1] = resolve
    })
    const opened2 = new Promise<void>((resolve) => {
      gates[2] = resolve
    })
    const asked: number[] = []
    const quote = cardsQuote()
    const { user, confirms } = renderOrder({ confirmAnswers: [confirmedOrder(37000)] })
    server.use(
      gatedPriceHandler(async ({ benefitCards }) => {
        if (!benefitCards) return
        asked.push(benefitCards.cards)
        await (benefitCards.cards === 1 ? opened1 : opened2)
      }, quote),
    )

    await pickCards(user)
    await waitFor(() => {
      expect(asked).toContain(1)
    }, WAIT)
    expect(await confirmButton()).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'More cards' }))
    await waitFor(() => {
      expect(asked).toContain(2)
    }, WAIT)
    await user.click(screen.getByRole('button', { name: 'Fewer cards' }))
    expect(await screen.findByText('1 card')).toBeInTheDocument()
    await new Promise((resolve) => {
      setTimeout(resolve, 300)
    })

    act(() => {
      gates[2]?.()
    })
    await new Promise((resolve) => {
      setTimeout(resolve, 300)
    })
    expect(await confirmButton()).toBeDisabled()
    expect(screen.queryByText(exactly(`−${czk(37000)}`))).not.toBeInTheDocument()

    act(() => {
      gates[1]?.()
    })
    expect(await screen.findByText(exactly(`−${czk(12300)}`), undefined, WAIT)).toBeInTheDocument()
    await enabledConfirm()
    await user.click(await confirmButton())
    await waitFor(() => {
      expect(confirms).toHaveLength(1)
    })
    expect(confirms[0]?.benefitCards).toEqual({
      providerId: MULTISPORT.providerId,
      cards: 1,
      expectedRemainderMinor: 24700,
    })
  })

  it('lets a customer who must prepay finish only once nothing is left (G-B4)', async () => {
    const scenario = { payLater: false }
    const { user, confirms } = renderOrder({
      order: cardsOrder(scenario),
      price: cardsQuote(scenario),
      confirmAnswers: [confirmedOrder(37000)],
    })

    expect(await screen.findByRole('radio', { name: /MultiSport/ })).toBeChecked()
    expect(screen.queryByRole('radio', { name: 'At the reception on arrival' })).not.toBeInTheDocument()
    expect(await screen.findByText('2 cards')).toBeInTheDocument()
    await enabledConfirm()

    await user.click(screen.getByRole('button', { name: 'Fewer cards' }))
    expect(await screen.findByText('1 card')).toBeInTheDocument()
    expect(
      await screen.findByText(
        exactly(
          `The remaining ${czk(24700)} for this sport cannot be paid at the reception. Add a card, or book directly at the reception.`,
        ),
        undefined,
        WAIT,
      ),
    ).toBeInTheDocument()
    expect(await confirmButton()).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'More cards' }))
    await enabledConfirm()
    expect(screen.queryByText(/cannot be paid/)).not.toBeInTheDocument()
    await user.click(await confirmButton())
    await waitFor(() => {
      expect(confirms[0]?.benefitCards?.expectedRemainderMinor).toBe(0)
    })
  })

  it('starts a customer who must prepay at the cards that cover the booking, and may go lower', async () => {
    const scenario = { ...THREE_CARDS, payLater: false }
    const { prices } = renderOrder({ order: cardsOrder(scenario), price: cardsQuote(scenario) })

    expect(await screen.findByText('3 cards')).toBeInTheDocument()
    await enabledConfirm()
    expect(screen.queryByText(/cannot be paid/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More cards' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Fewer cards' })).toBeEnabled()
    expect(prices.at(-1)?.benefitCards?.cards).toBe(3)
  })

  it('starts a customer who can pay at the reception at one card, even with more available', async () => {
    const { user } = renderOrder({ order: cardsOrder(THREE_CARDS), price: cardsQuote(THREE_CARDS) })
    await pickCards(user)

    expect(await screen.findByText('1 card')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More cards' })).toBeEnabled()
  })

  it('asks a customer who must prepay to remove the add-on when every card is used (G-B4)', async () => {
    const scenario = {
      payLater: false,
      offers: [ONE_CARD],
      figures: { 1: { coveredMinor: 37000, remainderMinor: 5000, courts: [] } },
    }
    renderOrder({ order: cardsOrder(scenario), price: cardsQuote(scenario) })

    expect(
      await screen.findByText(
        exactly(
          `The remaining ${czk(5000)} for this sport cannot be paid at the reception. Remove the add-on, or book directly at the reception.`,
        ),
        undefined,
        WAIT,
      ),
    ).toBeInTheDocument()
    expect(await confirmButton()).toBeDisabled()
  })

  it('says add-ons are not covered when every card is used and something is left (G-B3)', async () => {
    const scenario = { offers: [ONE_CARD], figures: { 1: { coveredMinor: 37000, remainderMinor: 5000, courts: [] } } }
    const { user } = renderOrder({ order: cardsOrder(scenario), price: cardsQuote(scenario) })
    await pickCards(user)

    expect(
      await screen.findByText(
        'Cards cover play only. You pay for the add-on at the reception on arrival.',
        undefined,
        WAIT,
      ),
    ).toBeInTheDocument()
  })

  it('shows the new figure when the coverage changed during the hold and confirms again (G-B5)', async () => {
    let tighter = false
    const before = cardsQuote()
    const after = cardsQuote({
      figures: { 1: { coveredMinor: 5000, remainderMinor: 32000, courts: [] } },
    })
    const { user, confirms } = renderOrder({
      price: (body) => (tighter ? after(body) : before(body)),
      confirmAnswers: [failure(409, 'BENEFIT_COVERAGE_CHANGED', ['32000']), confirmedOrder(37000)],
    })
    await pickCards(user)
    await enabledConfirm()

    tighter = true
    await user.click(await confirmButton())

    const note = await screen.findByRole('status', {}, WAIT)
    await waitFor(() => {
      expect(note).toHaveTextContent(/The card now covers less play, you pay CZK\s320\. Check the summary/)
    })
    expect(await figure(32000)).toBeInTheDocument()
    expect(screen.getByText('1 card')).toBeInTheDocument()

    await enabledConfirm()
    await user.click(await confirmButton())
    await waitFor(() => {
      expect(confirms).toHaveLength(2)
    })
    expect(confirms[1]?.benefitCards?.expectedRemainderMinor).toBe(32000)
  })

  it('lowers the count to the maximum on a refused confirmation, not back to one', async () => {
    let tighter = false
    const before = cardsQuote(THREE_CARDS)
    const after = cardsQuote({ ...THREE_CARDS, offers: [{ ...MULTISPORT, maxCards: 2 }] })
    const { user } = renderOrder({
      price: (body) => (tighter ? after(body) : before(body)),
      confirmAnswers: [failure(409, 'BENEFIT_CARDS_TOO_MANY', ['2'])],
    })
    await pickCards(user)
    await user.click(await screen.findByRole('button', { name: 'More cards' }))
    await user.click(await screen.findByRole('button', { name: 'More cards' }))
    expect(await screen.findByText('3 cards')).toBeInTheDocument()
    await enabledConfirm()

    tighter = true
    await user.click(await confirmButton())

    expect(await screen.findByText('2 cards', undefined, WAIT)).toBeInTheDocument()
    expect(await screen.findByText(/The card now covers more play/, undefined, WAIT)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More cards' })).toBeDisabled()
  })

  it('lowers the count to the maximum when the quote refuses it, not back to one', async () => {
    const quote = cardsQuote(THREE_CARDS)
    const { user, prices } = renderOrder({
      price: (body) => (body.benefitCards?.cards === 3 ? failure(409, 'BENEFIT_CARDS_TOO_MANY', ['2']) : quote(body)),
    })
    await pickCards(user)
    await user.click(await screen.findByRole('button', { name: 'More cards' }))
    await user.click(await screen.findByRole('button', { name: 'More cards' }))

    await waitFor(() => {
      expect(prices.some((body) => body.benefitCards?.cards === 3)).toBe(true)
    }, WAIT)
    expect(await screen.findByText('2 cards', undefined, WAIT)).toBeInTheDocument()
    expect(await figure(12400)).toBeInTheDocument()
  })

  it('takes the method away when the provider turned off during the hold (G-B5)', async () => {
    let off = false
    const on = cardsQuote()
    const none = cardsQuote({ offers: [] })
    const { user } = renderOrder({
      price: (body) => (off ? none(body) : on(body)),
      confirmAnswers: [failure(409, 'BENEFIT_NOT_COVERED', [])],
    })
    await pickCards(user)
    await enabledConfirm()

    off = true
    await user.click(await confirmButton())

    expect(
      await screen.findByText(
        'MultiSport is no longer valid for this sport. You can finish the booking and pay at the reception.',
        undefined,
        WAIT,
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'At the reception on arrival' })).toBeChecked()
    expect(screen.queryByRole('radio', { name: /MultiSport/ })).not.toBeInTheDocument()
    expect(screen.getByText('Total')).toBeInTheDocument()
  })

  it('gives a customer who must prepay the refusal when the only provider turned off (G-B5)', async () => {
    const scenario = { payLater: false }
    let off = false
    const on = cardsQuote(scenario)
    const none = cardsQuote({ ...scenario, offers: [] })
    const { user } = renderOrder({
      order: cardsOrder(scenario),
      price: (body) => (off ? none(body) : on(body)),
      confirmAnswers: [failure(409, 'BENEFIT_NOT_COVERED', [])],
    })
    await enabledConfirm()

    off = true
    await user.click(await confirmButton())

    expect(
      await screen.findByText(
        'This booking has to be paid in advance. We do not offer online payment yet; please book at the reception.',
        undefined,
        WAIT,
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Choose again' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Confirm booking' })).not.toBeInTheDocument()
  })

  it('picks among several providers from a dropdown, the stepper following the maximum (G-B7)', async () => {
    const scenario = {
      offers: [MULTISPORT, STUDENT],
      figures: {
        1: { coveredMinor: 37000, remainderMinor: 0, courts: [] },
        2: { coveredMinor: 37000, remainderMinor: 0, courts: [] },
      },
    }
    const { user, prices } = renderOrder({ order: cardsOrder(scenario), price: cardsQuote(scenario) })

    await pickCards(user, 'Benefit card')
    expect(await screen.findByText('1 card')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'More cards' }))
    expect(await screen.findByText('2 cards')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^Card/ }))
    await user.click(await screen.findByRole('option', { name: /MultiSport/ }))
    await user.click(screen.getByRole('button', { name: 'Confirm MultiSport' }))
    expect(await screen.findByText('2 cards')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^Card/ }))
    await user.click(await screen.findByRole('option', { name: /Student passes/ }))
    await user.click(screen.getByRole('button', { name: 'Confirm Student passes' }))

    expect(await screen.findByText('1 card')).toBeInTheDocument()
    expect(await screen.findByText('Student passes covers', undefined, WAIT)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More cards' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Fewer cards' })).toBeDisabled()
    expect(prices.at(-1)?.benefitCards).toEqual({ providerId: STUDENT.providerId, cards: 1 })
  })

  it('shows how the quote splits one number of cards over two courts (G-B6)', async () => {
    const courts = [KURT_2_ID, KURT_3_ID]
    const split = (resourceId: string, cards: number, remainderMinor: number) => ({
      resourceId,
      cards,
      coveredMinutes: 30,
      coveredMinor: 1,
      remainderMinor,
    })
    const scenario = {
      offers: [{ ...MULTISPORT, maxCards: 4 }],
      figures: {
        1: {
          coveredMinor: 18500,
          remainderMinor: 55500,
          courts: [split(KURT_2_ID, 1, 18500), split(KURT_3_ID, 0, 37000)],
        },
        2: { coveredMinor: 37000, remainderMinor: 37000, courts: [split(KURT_2_ID, 2, 0), split(KURT_3_ID, 0, 37000)] },
        3: { coveredMinor: 55500, remainderMinor: 18500, courts: [split(KURT_2_ID, 2, 0), split(KURT_3_ID, 1, 18500)] },
        4: { coveredMinor: 74000, remainderMinor: 0, courts: [split(KURT_2_ID, 2, 0), split(KURT_3_ID, 2, 0)] },
      },
    }
    const { user } = renderOrder({ order: cardsOrder(scenario, courts), price: cardsQuote(scenario) })
    await pickCards(user)
    expect(await screen.findByText('Kurt 2 · 1 card', undefined, WAIT)).toBeInTheDocument()
    expect(screen.getByText('Kurt 3 · 0 cards')).toBeInTheDocument()
    expect(screen.getByText(exactly(`to pay ${czk(18500)}`))).toBeInTheDocument()
    expect(screen.getByText(exactly(`to pay ${czk(37000)}`))).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'More cards' }))
    await user.click(screen.getByRole('button', { name: 'More cards' }))

    expect(await screen.findByText('Kurt 2 · 2 cards', undefined, WAIT)).toBeInTheDocument()
    expect(screen.getByText('Kurt 3 · 1 card')).toBeInTheDocument()
    expect(screen.getByText(exactly(`to pay ${czk(0)}`))).toBeInTheDocument()
    expect(screen.getByText(exactly(`to pay ${czk(18500)}`))).toBeInTheDocument()
  })
})

describe('Checkout entry with benefit cards', () => {
  const renderStart = (price: (body: BookingPriceRequestDto) => BookingPriceDto, order: HeldOrderDto) => {
    const holds: CreateHoldDto[] = []
    server.use(priceHandler([], price), holdHandler(holds, order), orderHandler(order), releaseHandler([]))
    renderWithProviders(
      <Routes>
        <Route path={CHECKOUT_START_ROUTE} element={<CheckoutStartView />} />
        <Route path={CHECKOUT_ROUTE} element={<CheckoutView />} />
      </Routes>,
      { route: checkoutStartPath(selection()) },
    )
    return holds
  }

  afterEach(async () => {
    cleanup()
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
  })

  it('holds for a customer who must prepay when a card can finish the booking', async () => {
    const scenario = { payLater: false }
    const holds = renderStart(cardsQuote(scenario), cardsOrder(scenario))

    expect(await screen.findByRole('radio', { name: /MultiSport/ })).toBeChecked()
    expect(holds).toHaveLength(1)
  })

  it('still refuses a customer who must prepay and has no card', async () => {
    const holds = renderStart((body) => quoteOf(body, { payLater: false }), heldOrder())

    expect(await screen.findByText(/has to be paid in advance/)).toBeInTheDocument()
    expect(holds).toEqual([])
    expect(within(document.body).queryByRole('radio')).not.toBeInTheDocument()
  })
})
