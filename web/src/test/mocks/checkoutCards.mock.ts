import { http, HttpResponse } from 'msw'

import { heldOrder, KURT_2_ID, quoteOf } from './checkout.mock'
import { isAuthorized, unauthorized } from './respond'

import type {
  BookingBenefitOfferDto,
  BookingBenefitPriceDto,
  BookingCheckoutDto,
  BookingPriceAnswerDto,
  BookingPriceDto,
  BookingPriceRequestDto,
} from 'src/api/model'

const PRICE_URL = 'http://localhost/api/booking/price'

export const MULTISPORT: BookingBenefitOfferDto = {
  providerId: 'c0000000-0000-4000-8000-000000000001',
  providerName: 'MultiSport',
  minutesPerCard: 30,
  maxCards: 2,
}

export const STUDENT: BookingBenefitOfferDto = {
  providerId: 'c0000000-0000-4000-8000-000000000002',
  providerName: 'Student passes',
  minutesPerCard: 60,
  maxCards: 1,
}

type CardsScenario = {
  offers?: BookingBenefitOfferDto[]
  payLater?: boolean
  // What the api answers per count. The figures are odd on purpose: a screen can only show them by reading them.
  figures?: Record<number, Pick<BookingBenefitPriceDto, 'coveredMinor' | 'remainderMinor' | 'courts'>>
}

const FIGURES: NonNullable<CardsScenario['figures']> = {
  1: { coveredMinor: 12300, remainderMinor: 24700, courts: [] },
  2: { coveredMinor: 37000, remainderMinor: 0, courts: [] },
}

// The api's quote: without cards the customer's ordinary methods; with cards `withCards` of its design §2.4.
export const cardsQuote =
  ({ offers = [MULTISPORT], payLater = true, figures = FIGURES }: CardsScenario = {}) =>
  (body: Pick<BookingPriceRequestDto, 'courts' | 'benefitCards'>): BookingPriceDto => {
    const quote = quoteOf(body, { payLater })
    const checkout: BookingCheckoutDto = {
      remainderMethods: payLater ? ['pay_later'] : [],
      payLaterReason: payLater ? 'group' : null,
      benefitOffers: offers,
      passOffers: [],
      voucherAccepted: false,
      credit: null,
    }
    const base = { ...quote, checkout }
    const asked = body.benefitCards
    const offer = offers.find(({ providerId }) => providerId === asked?.providerId)
    const answer = asked && figures[asked.cards]
    if (!asked || !offer || !answer) return base
    return {
      ...base,
      benefit: {
        providerId: offer.providerId,
        providerName: offer.providerName,
        minutesPerCard: offer.minutesPerCard,
        maxCards: offer.maxCards,
        cards: asked.cards,
        ...answer,
      },
      remainderMinor: answer.remainderMinor,
      checkout:
        answer.remainderMinor === 0
          ? {
              remainderMethods: ['pay_later'],
              payLaterReason: 'benefit_card',
              benefitOffers: offers,
              passOffers: [],
              voucherAccepted: false,
              credit: null,
            }
          : base.checkout,
    }
  }

export const cardsOrder = (scenario: CardsScenario = {}, courts = [KURT_2_ID]) =>
  heldOrder(courts, {
    price: cardsQuote(scenario)({ courts: courts.map((resourceId) => ({ resourceId, addOns: [] })) }),
  })

/** POST /booking/price waits for `gate(body)` before it answers, so a test decides the order of the answers. */
export const gatedPriceHandler = (
  gate: (body: BookingPriceRequestDto) => Promise<void>,
  answer: (body: BookingPriceRequestDto) => BookingPriceDto,
) =>
  http.post(PRICE_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as BookingPriceRequestDto
    await gate(body)
    return HttpResponse.json<BookingPriceAnswerDto>({ priced: true, ...answer(body) })
  })
