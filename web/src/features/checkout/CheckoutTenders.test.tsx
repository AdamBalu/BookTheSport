import { Route, Routes } from 'react-router'
import { http, HttpResponse } from 'msw'
import { vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { BOOK_ROUTE, BOOKING_CONFIRMED_ROUTE, CHECKOUT_ROUTE, PAYMENT_RETURN_ROUTE } from 'src/app/routes'
import { jihCentre, noOffersCentre } from 'src/test/fixtures/centre-context'
import {
  confirmedOrder,
  confirmHandler,
  heldOrder,
  KURT_2_ID,
  KURT_3_ID,
  ORDER_ID,
  orderHandler,
  priceHandler,
  quoteOf,
  releaseHandler,
  selection,
} from 'src/test/mocks/checkout.mock'
import { payHandler } from 'src/test/mocks/payments.mock'
import { failure, isAuthorized, unauthorized } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { leavePage } from 'src/utils/leavePage'
import { formatMoney } from 'src/utils/money'

import { checkoutPath } from './checkout.selection'
import { CheckoutView } from './CheckoutView'

import type {
  BookingBenefitOfferDto,
  BookingPriceDto,
  BookingPriceRequestDto,
  CentreContextDto,
  CheckoutPassDto,
  CodeCheckDto,
  CodeReason,
  ConfirmOrderDto,
  ErrorCode,
  PayOrderDto,
  RemainderMethod,
} from 'src/api/model'

vi.mock('src/utils/leavePage', () => ({ leavePage: vi.fn() }))

const API = 'http://localhost/api'
const PRICE = 37000
const PASS_ID = 'a0000000-0000-4000-8000-000000000001'
const OTHER_PASS_ID = 'a0000000-0000-4000-8000-000000000002'
const VOUCHER = 'TEST-2026-DEV0-1000'
const DISCOUNT = 'LETO-4FX9M2KQ7T3H'
const CARD = /Card or transfer/
const FIELD = 'Discount code or gift voucher'

const raw = (minor: number) => formatMoney(minor, 'CZK', 'en')
const czk = (minor: number) => raw(minor).replace(/\s/g, ' ')

const passOf = (change: Partial<CheckoutPassDto> = {}): CheckoutPassDto => ({
  passId: PASS_ID,
  name: 'Mix 8',
  validUntil: '2027-03-21',
  usesGranted: 5,
  remaining: 3,
  reservedUses: 0,
  usesNeeded: 1,
  coveredMinor: PRICE,
  remainderMinor: 0,
  courts: [{ resourceId: KURT_2_ID, uses: 1, coveredMinor: PRICE }],
  ...change,
})

const MULTISPORT: BookingBenefitOfferDto = {
  providerId: 'c0000000-0000-4000-8000-000000000001',
  providerName: 'MultiSport',
  minutesPerCard: 30,
  maxCards: 2,
}

type Scene = {
  offers?: CheckoutPassDto[]
  methods?: RemainderMethod[]
  benefitOffers?: BookingBenefitOfferDto[]
  voucherAccepted?: boolean
  voucherMinor?: number
  reservedMinor?: number
}

// The api's tender order for these tests: a discount takes 20 %, a pass what its offer covers, a voucher up to what it has.
const answerOf =
  ({
    offers = [],
    methods = ['gateway', 'pay_later'],
    benefitOffers = [],
    voucherAccepted = true,
    voucherMinor = 20000,
    reservedMinor = 0,
  }: Scene) =>
  (body: BookingPriceRequestDto): BookingPriceDto | Response => {
    const quote = quoteOf(body)
    if (body.passId && body.discountCode) return failure(409, 'DISCOUNT_NOT_WITH_PASS')
    const pass = offers.find(({ passId }) => passId === body.passId) ?? null
    const offMinor = body.discountCode ? Math.round(quote.totalMinor / 5) : 0
    const totalMinor = quote.totalMinor - offMinor
    const openMinor = totalMinor - (pass?.coveredMinor ?? 0)
    const usedMinor = body.voucherCode ? Math.min(voucherMinor, openMinor) : 0
    const remainderMinor = openMinor - usedMinor
    const tendered = pass !== null || body.voucherCode !== undefined
    return {
      ...quote,
      totalMinor,
      remainderMinor,
      discount: body.discountCode ? { label: '20 %', amountMinor: offMinor } : null,
      pass,
      voucher: body.voucherCode
        ? {
            last4: '1000',
            availableMinor: voucherMinor,
            reservedMinor,
            amountMinor: usedMinor,
            remainingAfterMinor: voucherMinor - usedMinor,
          }
        : null,
      checkout: {
        remainderMethods: remainderMinor === 0 && tendered ? ['none'] : methods,
        payLaterReason: null,
        benefitOffers,
        passOffers: offers,
        voucherAccepted,
        credit: null,
      },
    }
  }

const held = (scene: Scene, resourceIds = [KURT_2_ID]) => {
  const price = answerOf(scene)({
    ...selection(resourceIds),
    courts: resourceIds.map((resourceId) => ({ resourceId, addOns: [] })),
  })
  return heldOrder(resourceIds, { price: price as BookingPriceDto })
}

const codeHandler = (answers: Record<string, CodeCheckDto | Response>, codes: string[] = []) =>
  http.post(`${API}/codes/check`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const { code } = (await request.json()) as { code: string }
    codes.push(code)
    const answer = answers[code]
    if (answer instanceof Response) return answer
    return HttpResponse.json(answer ?? refused('not_valid'))
  })

const usable = (kind: 'discount' | 'voucher'): CodeCheckDto => ({
  kind,
  reason: null,
  last4: kind === 'voucher' ? '1000' : null,
  remainingMinor: kind === 'voucher' ? 60000 : null,
  validUntil: null,
})
const refused = (reason: CodeReason): CodeCheckDto => ({
  kind: null,
  reason,
  last4: null,
  remainingMinor: null,
  validUntil: null,
})

const KNOWN = { [VOUCHER]: usable('voucher'), [DISCOUNT]: usable('discount') }

type Options = {
  resourceIds?: string[]
  quote?: (body: BookingPriceRequestDto) => BookingPriceDto | Response
  codes?: Record<string, CodeCheckDto | Response>
  payAnswers?: Response[]
  confirmAnswers?: Response[]
  centre?: CentreContextDto
}

const renderCheckout = (scene: Scene, options: Options = {}) => {
  const { resourceIds = [KURT_2_ID], quote = answerOf(scene), codes = KNOWN, payAnswers, confirmAnswers } = options
  const { centre = jihCentre } = options
  const prices: BookingPriceRequestDto[] = []
  const pays: PayOrderDto[] = []
  const confirms: ConfirmOrderDto[] = []
  server.use(
    priceHandler(prices, quote),
    orderHandler(held(scene, resourceIds)),
    codeHandler(codes),
    payHandler(pays, payAnswers),
    confirmHandler(confirms, confirmAnswers ?? [confirmedOrder(PRICE)]),
    releaseHandler([]),
  )
  renderWithProviders(
    <Routes>
      <Route path={CHECKOUT_ROUTE} element={<CheckoutView />} />
      <Route path={BOOKING_CONFIRMED_ROUTE} element={<p>Confirmed page</p>} />
      <Route path={PAYMENT_RETURN_ROUTE} element={<p>Return page</p>} />
      <Route path={`${BOOK_ROUTE}/:activityId`} element={<p>Picker</p>} />
    </Routes>,
    { route: checkoutPath(ORDER_ID), centre },
  )
  return { user: userEvent.setup(), prices, pays, confirms }
}

const apply = async (user: ReturnType<typeof userEvent.setup>, code: string) => {
  await user.type(await screen.findByLabelText(FIELD), code)
  await user.click(screen.getByRole('button', { name: 'Apply' }))
}

const enabled = (name: string | RegExp) =>
  waitFor(() => {
    expect(screen.getByRole('button', { name })).toBeEnabled()
  })

const flush = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0)
  })

describe('CheckoutView, passes and codes', () => {
  beforeEach(() => {
    vi.mocked(leavePage).mockClear()
    window.localStorage.clear()
  })
  afterEach(async () => {
    cleanup()
    await flush()
  })

  describe('the pass tile', () => {
    it('offers one tile per pass, not chosen, with what each would take', async () => {
      renderCheckout({ offers: [passOf(), passOf({ passId: OTHER_PASS_ID, name: 'Squash 10×', remaining: 7 })] })

      const tile = await screen.findByRole('checkbox', { name: /Mix 8 pass/ })
      expect(tile).not.toBeChecked()
      expect(tile).toHaveAccessibleName(/3 of 5 uses left · takes 1/)
      expect(screen.getByRole('checkbox', { name: /Squash 10× pass/ })).not.toBeChecked()
      expect(screen.getByRole('button', { name: `Pay ${raw(PRICE)}` })).toBeInTheDocument()
    })

    it('covering all: no other method, no code field, "Confirm booking", and `none` with the figures the quote gave', async () => {
      const { user, confirms, pays, prices } = renderCheckout({ offers: [passOf()] })

      await user.click(await screen.findByRole('checkbox', { name: /Mix 8 pass/ }))

      expect(await screen.findByText('Pass · 1 use')).toBeInTheDocument()
      expect(screen.getByText('To pay')).toBeInTheDocument()
      expect(prices.at(-1)).toMatchObject({ passId: PASS_ID })
      await waitFor(() => {
        expect(screen.queryByRole('radio', { name: CARD })).not.toBeInTheDocument()
      })
      await waitFor(() => {
        expect(screen.queryByLabelText(FIELD)).not.toBeInTheDocument()
      })

      await enabled('Confirm booking')
      await user.click(screen.getByRole('button', { name: 'Confirm booking' }))
      await waitFor(() => {
        expect(confirms).toHaveLength(1)
      })
      expect(confirms[0]).toMatchObject({
        remainder: 'none',
        pass: { passId: PASS_ID, expectedUses: 1 },
        expectedRemainderMinor: 0,
      })
      expect(pays).toHaveLength(0)
    })

    it('tapped off brings back the methods and the field', async () => {
      const { user } = renderCheckout({ offers: [passOf()] })
      const tile = await screen.findByRole('checkbox', { name: /Mix 8 pass/ })

      await user.click(tile)
      await screen.findByText('Pass · 1 use')
      await user.click(screen.getByRole('checkbox', { name: /Mix 8 pass/ }))

      // Both come back while the pass's quote is still leaving, so wait until the field is the settled one
      await waitFor(() => {
        expect(screen.getByRole('radio', { name: CARD })).toBeInTheDocument()
        expect(screen.getByLabelText(FIELD)).toBeInTheDocument()
        expect(screen.queryByText('Pass · 1 use')).not.toBeInTheDocument()
      })
    })

    it('two courts, one covered: the court and the rest come from the quote', async () => {
      const offer = passOf({
        remaining: 1,
        coveredMinor: PRICE,
        remainderMinor: PRICE,
        courts: [{ resourceId: KURT_3_ID, uses: 1, coveredMinor: PRICE }],
      })
      const { user, pays } = renderCheckout({ offers: [offer] }, { resourceIds: [KURT_2_ID, KURT_3_ID] })

      const tile = await screen.findByRole('checkbox', { name: /Mix 8 pass/ })
      expect(tile).toHaveAccessibleName(new RegExp(`${raw(PRICE)} to pay`))
      await user.click(tile)

      expect(await screen.findByText('Pass · Kurt 3 · 1 use')).toBeInTheDocument()
      expect(screen.getByText('Left to pay')).toBeInTheDocument()
      await enabled(`Pay ${raw(PRICE)}`)
      await user.click(screen.getByRole('button', { name: `Pay ${raw(PRICE)}` }))
      await waitFor(() => {
        expect(pays).toHaveLength(1)
      })
      expect(pays[0]).toMatchObject({ pass: { passId: PASS_ID, expectedUses: 1 }, expectedRemainderMinor: PRICE })
    })

    it('two courts, both covered: one line, uses added up', async () => {
      const offer = passOf({
        usesNeeded: 2,
        coveredMinor: 2 * PRICE,
        courts: [
          { resourceId: KURT_2_ID, uses: 1, coveredMinor: PRICE },
          { resourceId: KURT_3_ID, uses: 1, coveredMinor: PRICE },
        ],
      })
      const { user } = renderCheckout({ offers: [offer] }, { resourceIds: [KURT_2_ID, KURT_3_ID] })

      await user.click(await screen.findByRole('checkbox', { name: /Mix 8 pass/ }))

      expect(await screen.findByText('Pass · 2 uses')).toBeInTheDocument()
    })

    it('says so when part of it is held by a live payment', async () => {
      renderCheckout({ offers: [passOf({ reservedUses: 1 })] })

      expect(await screen.findByText('Part of it is held by a payment in progress.')).toBeInTheDocument()
    })

    it('excludes MultiSport, each way', async () => {
      const { user, prices } = renderCheckout({ offers: [passOf()], benefitOffers: [MULTISPORT] })

      await user.click(await screen.findByRole('radio', { name: /MultiSport/ }))
      await screen.findByText('How many cards will you bring?')

      await user.click(screen.getByRole('checkbox', { name: /Mix 8 pass/ }))
      await screen.findByText('Pass · 1 use')
      expect(screen.queryByText('How many cards will you bring?')).not.toBeInTheDocument()
      expect(prices.at(-1)).toMatchObject({ passId: PASS_ID })
      expect(prices.at(-1)).not.toHaveProperty('benefitCards')
    })

    it('MultiSport taken leaves the pass', async () => {
      const offer = passOf({ remainderMinor: 5000, coveredMinor: PRICE - 5000 })
      const { user, prices } = renderCheckout({ offers: [offer], benefitOffers: [MULTISPORT] })

      await user.click(await screen.findByRole('checkbox', { name: /Mix 8 pass/ }))
      await screen.findByText('Pass · 1 use')
      await user.click(screen.getByRole('radio', { name: /MultiSport/ }))

      await waitFor(() => {
        expect(prices.at(-1)).toHaveProperty('benefitCards')
      })
      expect(prices.at(-1)).not.toHaveProperty('passId')
      expect(screen.getByRole('checkbox', { name: /Mix 8 pass/ })).not.toBeChecked()
    })

    it('a pass the quote refuses comes off, and says so', async () => {
      const scene = { offers: [passOf()] }
      const answer = answerOf(scene)
      renderCheckout(scene, {
        quote: (body) => (body.passId ? failure(409, 'PASS_NOT_APPLICABLE') : answer(body)),
      })

      fireEvent.click(await screen.findByRole('checkbox', { name: /Mix 8 pass/ }))

      expect(await screen.findByText('This pass cannot be used for this booking.')).toBeInTheDocument()
      expect(screen.getByRole('checkbox', { name: /Mix 8 pass/ })).not.toBeChecked()
    })
  })

  describe('the code field', () => {
    it('a discount code: a row, a summary line, a lower price, and the code on the payment', async () => {
      const { user, pays } = renderCheckout({})

      await apply(user, DISCOUNT)

      expect(await screen.findByText(`Discount 20 %, −${czk(7400)}`)).toBeInTheDocument()
      expect(screen.getByText('Discount 20 %')).toBeInTheDocument()
      expect(screen.getByText('Total')).toBeInTheDocument()
      expect(screen.getByLabelText(FIELD)).toHaveValue('')
      await enabled(`Pay ${raw(29600)}`)
      await user.click(screen.getByRole('button', { name: `Pay ${raw(29600)}` }))
      await waitFor(() => {
        expect(pays).toHaveLength(1)
      })
      expect(pays[0]).toMatchObject({ discountCode: DISCOUNT, expectedRemainderMinor: 29600 })
    })

    it('a voucher: what it pays and what stays on it, and the rest through the gateway', async () => {
      const { user, pays } = renderCheckout({ voucherMinor: 50000 }, { quote: answerOf({ voucherMinor: 20000 }) })

      await apply(user, VOUCHER)

      expect(await screen.findByText(`Voucher ••••1000, uses ${czk(20000)}`)).toBeInTheDocument()
      expect(screen.getByText('Voucher')).toBeInTheDocument()
      expect(screen.getByText('Left to pay')).toBeInTheDocument()
      await enabled(`Pay ${raw(17000)}`)
      await user.click(screen.getByRole('button', { name: `Pay ${raw(17000)}` }))
      await waitFor(() => {
        expect(pays).toHaveLength(1)
      })
      expect(pays[0]).toMatchObject({ voucherCode: VOUCHER, expectedRemainderMinor: 17000 })
    })

    it('says what stays on the voucher, and when part of it is held', async () => {
      const { user } = renderCheckout({ voucherMinor: 60000 })
      await apply(user, VOUCHER)
      expect(await screen.findByText(`${czk(23000)} stays on it`)).toBeInTheDocument()
      cleanup()

      const reserved = renderCheckout({ voucherMinor: 20000, reservedMinor: 5000 })
      await apply(reserved.user, VOUCHER)
      expect(await screen.findByText('Part of it is held by a payment in progress.')).toBeInTheDocument()
    })

    it('a voucher covering all: no method to choose, "Confirm booking" with `none`', async () => {
      const { user, confirms } = renderCheckout({ voucherMinor: 60000 })

      await apply(user, VOUCHER)

      expect(await screen.findByText('To pay')).toBeInTheDocument()
      expect(screen.queryByRole('radio', { name: CARD })).not.toBeInTheDocument()
      expect(screen.getByLabelText(FIELD)).toBeInTheDocument()
      await enabled('Confirm booking')
      await user.click(screen.getByRole('button', { name: 'Confirm booking' }))
      await waitFor(() => {
        expect(confirms).toHaveLength(1)
      })
      expect(confirms[0]).toMatchObject({ remainder: 'none', voucherCode: VOUCHER, expectedRemainderMinor: 0 })
    })

    it('one of each: the field goes, and each comes off on its own', async () => {
      const { user } = renderCheckout({})

      await apply(user, DISCOUNT)
      await screen.findByText(`Discount 20 %, −${czk(7400)}`)
      await apply(user, VOUCHER)
      await screen.findByText(`Voucher ••••1000, uses ${czk(20000)}`)

      await waitFor(() => {
        expect(screen.queryByLabelText(FIELD)).not.toBeInTheDocument()
      })
      await user.click(screen.getByRole('button', { name: 'Remove the voucher' }))
      expect(await screen.findByLabelText(FIELD)).toBeInTheDocument()
      expect(screen.queryByText(/^Voucher ••••/)).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Remove the discount code' }))
      await waitFor(() => {
        expect(screen.queryByText(/^Discount 20 %/)).not.toBeInTheDocument()
      })
    })

    it.each<[CodeReason, string]>([
      ['not_valid', "We don't know this code."],
      ['expired', 'This code has expired.'],
      ['used_up', 'This code has been used up.'],
      ['not_for_activity', "This code doesn't apply to this service."],
      ['empty', 'There is nothing left on this voucher.'],
      ['not_ready', "This voucher isn't ready yet. Please try again in a moment."],
    ])('refuses `%s` in the field, and keeps what was typed', async (reason, copy) => {
      const { user, prices } = renderCheckout({}, { codes: { WRONG: refused(reason) } })

      await apply(user, 'WRONG')

      expect(await screen.findByRole('alert')).toHaveTextContent(copy)
      expect(screen.getByLabelText(FIELD)).toHaveValue('WRONG')
      expect(screen.getByLabelText(FIELD)).toHaveAttribute('aria-invalid', 'true')
      expect(prices.some((body) => 'discountCode' in body || 'voucherCode' in body)).toBe(false)
    })

    it('reads a code longer than any as unknown, not as an outage (breaker C3)', async () => {
      const long = 'X'.repeat(65)
      const { user } = renderCheckout({}, { codes: { [long]: failure(400, 'VALIDATION_FAILED') } })

      await apply(user, long)

      expect(await screen.findByRole('alert')).toHaveTextContent("We don't know this code.")
    })

    it('blocked after too many tries', async () => {
      const { user } = renderCheckout({}, { codes: { WRONG: failure(429, 'CODE_ATTEMPTS_BLOCKED') } })

      await apply(user, 'WRONG')

      expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts. Please try again in a moment.')
    })

    it('a discount beside a pass, either way round', async () => {
      const offer = passOf({ remainderMinor: 5000, coveredMinor: PRICE - 5000 })
      const { user } = renderCheckout({ offers: [offer] })

      await user.click(await screen.findByRole('checkbox', { name: /Mix 8 pass/ }))
      await screen.findByText('Pass · 1 use')
      await apply(user, DISCOUNT)
      expect(await screen.findByRole('alert')).toHaveTextContent('A discount code cannot be used together with a pass.')
      await user.click(screen.getByRole('checkbox', { name: /Mix 8 pass/ }))
      await waitFor(() => {
        expect(screen.queryByText('Pass · 1 use')).not.toBeInTheDocument()
      })
      await user.clear(screen.getByLabelText(FIELD))
      await apply(user, DISCOUNT)
      await screen.findByText(`Discount 20 %, −${czk(7400)}`)

      await user.click(screen.getByRole('checkbox', { name: /Mix 8 pass/ }))

      expect(await screen.findByRole('alert')).toHaveTextContent('A discount code cannot be used together with a pass.')
      expect(screen.getByRole('checkbox', { name: /Mix 8 pass/ })).not.toBeChecked()
    })

    it('a second code of a kind is refused, never silently replaced', async () => {
      const { user } = renderCheckout({}, { codes: { ...KNOWN, OTHER: usable('discount') } })

      await apply(user, DISCOUNT)
      await screen.findByText(`Discount 20 %, −${czk(7400)}`)
      await apply(user, 'OTHER')

      expect(await screen.findByRole('alert')).toHaveTextContent('A discount code is already applied. Remove it first.')
      expect(screen.getByText(`Discount 20 %, −${czk(7400)}`)).toBeInTheDocument()
    })

    it('a voucher where the sport takes none is refused in the field', async () => {
      const { user, prices } = renderCheckout({ voucherAccepted: false })

      await apply(user, VOUCHER)

      expect(await screen.findByRole('alert')).toHaveTextContent('This sport cannot be paid by voucher.')
      expect(prices.some((body) => 'voucherCode' in body)).toBe(false)
    })

    it('Enter applies the code and does not submit the checkout', async () => {
      const { user, pays, confirms } = renderCheckout({})

      await user.type(await screen.findByLabelText(FIELD), `${DISCOUNT}{Enter}`)

      expect(await screen.findByText(`Discount 20 %, −${czk(7400)}`)).toBeInTheDocument()
      expect(pays).toHaveLength(0)
      expect(confirms).toHaveLength(0)
    })

    it.each<[ErrorCode, string]>([
      ['CODE_EXPIRED', 'This code has expired.'],
      ['CODE_ATTEMPTS_BLOCKED', 'Too many attempts. Please try again in a moment.'],
    ])('a code the quote stops taking (%s) comes off and goes back to the field', async (code, copy) => {
      const answer = answerOf({})
      const { user } = renderCheckout({}, { quote: (body) => (body.voucherCode ? failure(409, code) : answer(body)) })

      await apply(user, VOUCHER)

      expect(await screen.findByRole('alert')).toHaveTextContent(copy)
      expect(screen.getByLabelText(FIELD)).toHaveValue(VOUCHER)
      expect(screen.queryByText(/^Voucher ••••/)).not.toBeInTheDocument()
    })
  })

  describe('refusals of the payment', () => {
    it('TENDERS_CHANGED: says so, asks again, moves no money and pays on the next tap', async () => {
      const { user, pays, prices } = renderCheckout({}, { payAnswers: [failure(409, 'TENDERS_CHANGED', ['22000'])] })

      await apply(user, VOUCHER)
      await enabled(`Pay ${raw(17000)}`)
      const asked = prices.length
      await user.click(screen.getByRole('button', { name: `Pay ${raw(17000)}` }))

      expect(await screen.findByText('The amounts have changed. Check them and confirm again.')).toBeInTheDocument()
      await waitFor(() => {
        expect(prices.length).toBeGreaterThan(asked)
      })
      expect(leavePage).not.toHaveBeenCalled()
      expect(pays).toHaveLength(1)
    })

    it.each<[ErrorCode, string]>([
      ['CODE_USED_UP', 'This code has been used up.'],
      ['DISCOUNT_NOT_WITH_PASS', 'A discount code cannot be used together with a pass.'],
    ])('%s takes the code off and goes back to the field', async (code, copy) => {
      const { user } = renderCheckout({}, { payAnswers: [failure(409, code)] })

      await apply(user, DISCOUNT)
      await enabled(`Pay ${raw(29600)}`)
      await user.click(screen.getByRole('button', { name: `Pay ${raw(29600)}` }))

      expect(await screen.findByRole('alert')).toHaveTextContent(copy)
      expect(screen.getByLabelText(FIELD)).toHaveValue(DISCOUNT)
      expect(leavePage).not.toHaveBeenCalled()
    })

    it('PASS_NOT_APPLICABLE takes the pass off', async () => {
      const offer = passOf({ remainderMinor: 5000, coveredMinor: PRICE - 5000 })
      const { user } = renderCheckout({ offers: [offer] }, { payAnswers: [failure(409, 'PASS_NOT_APPLICABLE')] })

      await user.click(await screen.findByRole('checkbox', { name: /Mix 8 pass/ }))
      await enabled(`Pay ${raw(5000)}`)
      await user.click(screen.getByRole('button', { name: `Pay ${raw(5000)}` }))

      expect(await screen.findByText('This pass cannot be used for this booking.')).toBeInTheDocument()
      expect(screen.getByRole('checkbox', { name: /Mix 8 pass/ })).not.toBeChecked()
    })

    it('VOUCHER_EMPTY on the confirmation: the voucher comes off', async () => {
      const { user } = renderCheckout({ voucherMinor: 60000 }, { confirmAnswers: [failure(409, 'VOUCHER_EMPTY')] })

      await apply(user, VOUCHER)
      await enabled('Confirm booking')
      await user.click(screen.getByRole('button', { name: 'Confirm booking' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('There is nothing left on this voucher.')
    })
  })

  it('the code is never in a URL or in storage, also on the way to the gateway', async () => {
    const { user, pays } = renderCheckout({})

    await apply(user, VOUCHER)
    await enabled(`Pay ${raw(17000)}`)
    await user.click(screen.getByRole('button', { name: `Pay ${raw(17000)}` }))
    await waitFor(() => {
      expect(pays).toHaveLength(1)
    })

    expect(window.location.href).not.toContain(VOUCHER)
    const stored = [window.localStorage, window.sessionStorage].flatMap((storage) =>
      Object.keys(storage).map((key) => `${key}=${String(storage.getItem(key))}`),
    )
    expect(stored.join()).not.toContain(VOUCHER)
    expect(stored.join()).toContain('bts-checkout-choice')
  })

  it('keeps the pass, not the codes, for the way back from the gateway', async () => {
    const offer = passOf({ remainderMinor: 5000, coveredMinor: PRICE - 5000 })
    const { user, pays } = renderCheckout({ offers: [offer] })

    await user.click(await screen.findByRole('checkbox', { name: /Mix 8 pass/ }))
    await enabled(`Pay ${raw(5000)}`)
    await user.click(screen.getByRole('button', { name: `Pay ${raw(5000)}` }))
    await waitFor(() => {
      expect(pays).toHaveLength(1)
    })
    cleanup()

    renderCheckout({ offers: [offer] })

    expect(await screen.findByRole('checkbox', { name: /Mix 8 pass/ })).toBeChecked()
    expect(screen.getByLabelText(FIELD)).toHaveValue('')
  })

  describe('what the centre has for a code to match', () => {
    const only = (offers: Partial<typeof jihCentre.offers>) => ({
      ...noOffersCentre,
      offers: { ...noOffersCentre.offers, ...offers },
    })

    it('nothing: no field from the first render, and the rest of the page as ever', async () => {
      renderCheckout({ offers: [passOf()] }, { centre: noOffersCentre })

      expect(await screen.findByRole('checkbox', { name: /Mix 8 pass/ })).toBeInTheDocument()
      expect(screen.queryByLabelText(FIELD)).not.toBeInTheDocument()
    })

    it.each([
      ['a live discount code', { discountCodes: true }],
      ['a voucher to type', { voucherCodes: true }],
    ])('%s: the field', async (_name, offers) => {
      renderCheckout({}, { centre: only(offers) })

      expect(await screen.findByLabelText(FIELD)).toBeInTheDocument()
    })

    it('nothing else takes it and no voucher exists: the refusal, not a promise of a voucher', async () => {
      renderCheckout({ methods: [] }, { centre: noOffersCentre })

      expect(
        await screen.findByText(
          'This booking has to be paid in advance. We do not offer online payment yet; please book at the reception.',
        ),
      ).toBeInTheDocument()
      expect(screen.queryByText(/voucher/)).not.toBeInTheDocument()
    })

    it('only a discount code at the centre: the pass line names no voucher', async () => {
      renderCheckout({ methods: [], offers: [passOf()] }, { centre: only({ discountCodes: true }) })

      expect(
        await screen.findByText('Online you can only pay here with a pass. Choose it, or book at the reception.'),
      ).toBeInTheDocument()
    })
  })

  describe('where nothing else can take it (sever)', () => {
    const offline: Scene = { methods: [] }

    it('the field stands in for the method, and the button sleeps', async () => {
      renderCheckout(offline)

      expect(
        await screen.findByText('Online you can only pay here by voucher. Otherwise book at the reception.'),
      ).toBeInTheDocument()
      expect(screen.getByLabelText(FIELD)).toBeInTheDocument()
      expect(screen.queryByText('Payment')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeDisabled()
      expect(screen.queryByText('You pay at the reception on arrival.')).not.toBeInTheDocument()
    })

    it('a pass on offer and nothing chosen: says why the button sleeps, and a tap wakes it', async () => {
      const { user } = renderCheckout({ methods: [], offers: [passOf()], voucherAccepted: false })
      const note = 'Online you can only pay here with a pass. Choose it, or book at the reception.'

      expect(await screen.findByText(note)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeDisabled()

      await user.click(screen.getByRole('checkbox', { name: /Mix 8 pass/ }))

      await enabled('Confirm booking')
      expect(screen.queryByText(note)).not.toBeInTheDocument()
    })

    it('a pass on offer where the sport takes vouchers too: the line names both', async () => {
      renderCheckout({ methods: [], offers: [passOf()], voucherAccepted: true })

      expect(
        await screen.findByText(
          'Online you can only pay here with a pass or a voucher. Choose one, or book at the reception.',
        ),
      ).toBeInTheDocument()
    })

    it('the voucher pays part: the rest has no way online', async () => {
      const { user } = renderCheckout(offline)

      await apply(user, VOUCHER)

      expect(
        await screen.findByText(`The remaining ${czk(17000)} cannot be paid online here. Book at the reception.`),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeDisabled()
    })

    it('the voucher pays all: the button wakes', async () => {
      const { user, confirms } = renderCheckout({ ...offline, voucherMinor: 60000 })

      await apply(user, VOUCHER)

      await enabled('Confirm booking')
      await user.click(screen.getByRole('button', { name: 'Confirm booking' }))
      await waitFor(() => {
        expect(confirms).toHaveLength(1)
      })
      expect(confirms[0]).toMatchObject({ remainder: 'none' })
    })

    it('with cards on offer they come first, and the voucher field stays', async () => {
      renderCheckout({ methods: [], benefitOffers: [MULTISPORT] })

      expect(await screen.findByText('How many cards will you bring?')).toBeInTheDocument()
      expect(screen.getByLabelText(FIELD)).toBeInTheDocument()
      expect(screen.queryByText(/Online you can only pay/)).not.toBeInTheDocument()
    })

    it('no voucher and no pass where the sport takes none: the prepay state', async () => {
      renderCheckout({ methods: [], voucherAccepted: false })

      expect(await screen.findByRole('link', { name: 'Choose again' })).toBeInTheDocument()
      expect(screen.queryByLabelText(FIELD)).not.toBeInTheDocument()
    })
  })
})
