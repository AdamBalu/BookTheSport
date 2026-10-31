import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { apiErrorCode, apiErrorDetails } from 'src/utils/apiError'

import { invalidatePrices, type OrderAddOns, useCheckoutPrice } from './checkout.queries'

import type { BenefitCardsReqDto, BookingBenefitOfferDto, HeldOrderDto } from 'src/api/model'

// The api's maximum is what the court time needs, so it is also the fewest cards that cover the whole booking: where
// the desk takes no remainder, the first count that can be confirmed. Everyone else starts at one.
const startOf = ({ providerId, maxCards }: BookingBenefitOfferDto, atDesk: boolean): BenefitCardsReqDto => ({
  providerId,
  cards: atDesk ? 1 : maxCards,
})

// The method and the cards of a checkout, and the quote for them. The hold's answer says whether the desk takes a
// remainder at all: a quote with cards says [pay_later] for anyone whose cards cover everything (§2.4). Every figure is
// the quote's; `answered` means it belongs to the last choice, the only one a confirmation may go on.
export const useCheckoutCards = (order: HeldOrderDto, addOns: OrderAddOns) => {
  const queryClient = useQueryClient()
  const held = order.price.checkout
  const atDesk = (held?.remainderMethods.length ?? 0) > 0
  const [chosen, setChosen] = useState<BenefitCardsReqDto | null>(() => {
    const [first] = held?.benefitOffers ?? []
    return !atDesk && first ? startOf(first, atDesk) : null
  })
  const [gone, setGone] = useState<{ ids: string[]; name: string | null }>({ ids: [], name: null })
  const [change, setChange] = useState<'less' | 'more' | null>(null)
  const { query, request, current, answered } = useCheckoutPrice(order, addOns, chosen)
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
  if (chosen && refusal === 'BENEFIT_NOT_COVERED') leaveProvider(chosen.providerId)
  if (chosen && refusal === 'BENEFIT_CARDS_TOO_MANY')
    setChosen({ ...chosen, cards: Number(apiErrorDetails(query.error)[0]) })
  const [next] = offers
  if (!chosen && !atDesk && next) setChosen(startOf(next, atDesk))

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
    atDesk,
    offers,
    chosen,
    benefit,
    goneName: gone.name,
    change: answered ? change : null,
    waiting: chosen !== null && !answered,
    prepayRefused: chosen !== null && answered && query.isSuccess && price.checkout?.remainderMethods.length === 0,
    noMethod: !atDesk && !chosen && offers.length === 0,
    choose,
    pick: (offer: BookingBenefitOfferDto) => {
      if (offer.providerId !== chosen?.providerId) choose(startOf(offer, atDesk))
    },
    refused,
    clearNotes: () => {
      setChange(null)
      setGone(({ ids }) => ({ ids, name: null }))
    },
  }
}
