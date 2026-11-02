import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { useCentre } from 'src/centre/useCentre'
import { apiErrorCode, apiErrorDetails } from 'src/utils/apiError'

import { addOnRefused, invalidatePrices, type OrderAddOns, payableMethods, useCheckoutPrice } from './checkout.queries'

import type { TenderChoice } from './useCheckoutTenders'
import type { BenefitCardsReqDto, BookingBenefitOfferDto, HeldOrderDto } from 'src/api/model'

// The api's maximum is what the court time needs, so it is also the fewest cards that cover the whole booking: where
// nothing takes a remainder, the first count that can be confirmed. Everyone else starts at one.
const startOf = ({ providerId, maxCards }: BookingBenefitOfferDto, payable: boolean): BenefitCardsReqDto => ({
  providerId,
  cards: payable ? 1 : maxCards,
})

// The cards of a checkout, and the quote for them. The hold's answer says whether anything takes a remainder at all:
// a quote with cards says [pay_later] for anyone whose cards cover everything (§2.4). Every figure is the quote's;
// `answered` means it belongs to the last choice, the only one a confirmation may go on. `restored`: the cards chosen
// before the page left for the gateway. `creditOn`: the credit tile, which can be what takes the remainder. A pass can
// also finish an order nothing else takes, so with one on offer no card is pressed on the customer; a voucher keeps the
// checkout open where nothing else does (G-V8).
export const useCheckoutCards = (
  order: HeldOrderDto,
  addOns: OrderAddOns,
  restored: BenefitCardsReqDto | null,
  creditOn: boolean,
  tenders: TenderChoice,
) => {
  const queryClient = useQueryClient()
  const { voucherCodes } = useCentre().offers
  const held = order.price.checkout
  const heldMethods = payableMethods(held)
  const payable = heldMethods.length > 0 || payableMethods(held, true).length > 0
  const passOnOffer = (held?.passOffers.length ?? 0) > 0
  const cardsFirst = !payable && !passOnOffer
  const [chosen, setChosen] = useState<BenefitCardsReqDto | null>(() => {
    if (restored) return restored
    const [first] = held?.benefitOffers ?? []
    return cardsFirst && first ? startOf(first, payable) : null
  })
  const [gone, setGone] = useState<{ ids: string[]; name: string | null }>({ ids: [], name: null })
  const [change, setChange] = useState<'less' | 'more' | null>(null)
  const { query, request, current, answered } = useCheckoutPrice(order, addOns, chosen, tenders)
  const price = query.data ?? order.price
  const offers = (price.checkout?.benefitOffers ?? []).filter(({ providerId }) => !gone.ids.includes(providerId))
  const benefit = chosen && price.benefit

  const leaveProvider = (providerId: string) => {
    const left = [...(price.checkout?.benefitOffers ?? []), ...(held?.benefitOffers ?? [])].find(
      (offer) => offer.providerId === providerId,
    )
    setGone(({ ids }) => ({ ids: [...ids, providerId], name: left?.providerName ?? null }))
    setChosen(null)
    setChange(null)
  }

  // A count or a provider the coverage no longer allows comes back on the quote too; the answer moves the choice on.
  const refusal = current && chosen ? apiErrorCode(query.error) : null
  const settledError = current && !query.isFetching ? query.error : null
  const unpriced = current && apiErrorCode(query.error) === 'PRICE_UNAVAILABLE'
  if (chosen && refusal === 'BENEFIT_NOT_COVERED') leaveProvider(chosen.providerId)
  if (chosen && refusal === 'BENEFIT_CARDS_TOO_MANY')
    setChosen({ ...chosen, cards: Number(apiErrorDetails(query.error)[0]) })
  const [next] = offers
  if (!chosen && cardsFirst && next) setChosen(startOf(next, payable))

  const choose = (cards: BenefitCardsReqDto | null) => {
    setChosen(cards)
    setChange(null)
  }

  // What a refused confirmation changes here; false leaves the refusal to the form.
  const refused = async (error: unknown) => {
    if (!chosen) return false
    const code = apiErrorCode(error)
    const [detail] = apiErrorDetails(error)
    if (code === 'BENEFIT_NOT_COVERED') {
      leaveProvider(chosen.providerId)
    } else if (code === 'BENEFIT_CARDS_TOO_MANY') {
      setChosen({ ...chosen, cards: Number(detail) })
      setChange('more')
    } else if (code === 'BENEFIT_COVERAGE_CHANGED') {
      setChange(Number(detail) > (benefit?.remainderMinor ?? 0) ? 'less' : 'more')
    } else {
      if (code === 'PAYMENT_METHOD_UNAVAILABLE') await invalidatePrices(queryClient)
      return false
    }
    await invalidatePrices(queryClient)
    return true
  }

  return {
    request,
    price,
    atDesk: heldMethods.includes('pay_later'),
    offers,
    chosen,
    benefit,
    goneName: gone.name,
    change: answered ? change : null,
    answered,
    quoteError: current ? query.error : null,
    // The time lost its price since the hold: a refetch that fails keeps its last answer, so this is the one way to tell.
    unpriced,
    // The button still works: pressing it finds the add-on and takes it off (G17).
    addOnRefused: settledError !== null && addOnRefused(settledError),
    // Nothing moves the choice on from this quote's refusal, so the page says why and offers it again.
    quoteFailed: settledError !== null && !unpriced && !addOnRefused(settledError),
    retryQuote: () => void query.refetch(),
    prepayRefused:
      chosen !== null && answered && query.isSuccess && payableMethods(price.checkout, creditOn).length === 0,
    noMethod: cardsFirst && !(voucherCodes && (held?.voucherAccepted ?? false)) && !chosen && offers.length === 0,
    choose,
    pick: (offer: BookingBenefitOfferDto) => {
      if (offer.providerId !== chosen?.providerId) choose(startOf(offer, payable))
    },
    refused,
    clearNotes: () => {
      setChange(null)
      setGone(({ ids }) => ({ ids, name: null }))
    },
  }
}
