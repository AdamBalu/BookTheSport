import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import { useBookingsConfirm } from 'src/api/endpoints/bookings/bookings'
import { getMyHoldingsGetMineQueryKey } from 'src/api/endpoints/holdings/holdings'
import { getMyOrdersGetQueryKey } from 'src/api/endpoints/my-bookings/my-bookings'
import { useOrderPaymentsPay } from 'src/api/endpoints/payments/payments'
import { useWalletRefresh } from 'src/components/credit/useWalletRefresh'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'
import { leavePage } from 'src/utils/leavePage'

import { storeChoice } from './checkout.choice'
import {
  type Checkout,
  checkoutQuery,
  creditDrawOf,
  goneAddOns,
  invalidatePrices,
  payableMethods,
  priceQuery,
} from './checkout.queries'
import { type CheckoutValues, chosenAddOns } from './checkout.schema'

import type { useCheckoutCards } from './useCheckoutCards'
import type { CheckoutTendersState } from './useCheckoutTenders'
import type { UseFormGetValues, UseFormSetValue } from 'react-hook-form'
import type { BookingPriceDto, RemainderMethod } from 'src/api/model'
import type { CheckoutMethodState } from 'src/components/payment/useCheckoutMethod'

type CheckoutSubmitOptions = {
  checkout: Checkout
  cards: ReturnType<typeof useCheckoutCards>
  method: CheckoutMethodState
  tenders: CheckoutTendersState
  creditOn: boolean
  getValues: UseFormGetValues<CheckoutValues>
  setValue: UseFormSetValue<CheckoutValues>
  onSettle: (change: Partial<Checkout>) => void
}

const goneKey = (bookingId: string, addOnId: string) => `${bookingId}:${addOnId}`

// How a confirmation settles what the quote leaves: nothing left is `none` (passes design §4.1), credit paying all of it
// is `credit`, and the desk takes the rest.
const remainderOf = (quote: BookingPriceDto, creditOn: boolean): RemainderMethod => {
  const methods = payableMethods(quote.checkout, creditOn)
  if (methods.includes('credit')) return 'credit'
  return quote.remainderMinor === 0 && methods.includes('none') ? 'none' : 'pay_later'
}

// What the button does (design §18.4, payments design §10): the fresh quote, then the confirmation or the start of a
// payment, and what a refusal changes on the page. Paying leaves the page: `paying` and the choice are written first,
// so neither of the page's two ways of leaving lets the hold go, and the way back finds what was chosen.
export const useCheckoutSubmit = ({
  checkout,
  cards,
  method,
  tenders,
  creditOn,
  getValues,
  setValue,
  onSettle,
}: CheckoutSubmitOptions) => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { enqueueSnackbar } = useSnackbar()
  const { order } = checkout
  const [termsVersion, setTermsVersion] = useState(order.termsConsent?.version ?? null)
  const [changedTotal, setChangedTotal] = useState<number | null>(null)
  const [gone, setGone] = useState<string[]>([])
  const [goneNotice, setGoneNotice] = useState<string[]>([])
  const [gatewayDown, setGatewayDown] = useState(false)
  const [creditChanged, setCreditChanged] = useState(false)
  const [tendersChanged, setTendersChanged] = useState(false)
  const [checking, setChecking] = useState(false)
  const confirm = useBookingsConfirm()
  const pay = useOrderPaymentsPay()
  const { refreshMoney } = useWalletRefresh()

  const dropGone = async () => {
    const removed = await goneAddOns(queryClient, order, chosenAddOns(getValues('addOns')))
    if (removed.length === 0) return false
    const keys = new Set(removed.map(({ bookingId, addOnId }) => goneKey(bookingId, addOnId)))
    const kept = Object.entries(getValues('addOns')).map(([bookingId, perAddOn]) => [
      bookingId,
      Object.fromEntries(Object.entries(perAddOn).filter(([addOnId]) => !keys.has(goneKey(bookingId, addOnId)))),
    ])
    setValue('addOns', Object.fromEntries(kept) as CheckoutValues['addOns'])
    setGone((current) => [...current, ...keys])
    setGoneNotice([
      ...new Set(removed.map(({ addOnId }) => order.addOns.find((addOn) => addOn.addOnId === addOnId)?.name ?? '')),
    ])
    return true
  }

  const fail = async (error: unknown) => {
    const code = apiErrorCode(error)
    if (await cards.refused(error)) return
    if (tenders.refused(error)) {
      await invalidatePrices(queryClient)
    } else if (code === 'TENDERS_CHANGED') {
      setTendersChanged(true)
      await invalidatePrices(queryClient)
    } else if (code === 'PRICE_CHANGED') {
      setChangedTotal(Number(apiErrorDetails(error)[0]))
      await queryClient.invalidateQueries({ queryKey: priceQuery(cards.request).queryKey })
    } else if (code === 'HOLD_EXPIRED' || code === 'BOOKING_NOT_HELD') {
      onSettle({ deadline: 0 })
    } else if (code === 'TERMS_CONSENT_REQUIRED') {
      setTermsVersion(Number(apiErrorDetails(error)[0]))
      setValue('acceptTerms', false)
    } else if (code === 'GATEWAY_UNAVAILABLE') {
      setGatewayDown(true)
    } else if (code === 'PAYMENT_ATTEMPTS_EXCEEDED') {
      method.attemptsRanOut()
    } else if (code === 'CREDIT_CHANGED') {
      setCreditChanged(true)
      await invalidatePrices(queryClient)
    } else if (code === 'PAYMENT_IN_PROGRESS') {
      await queryClient.invalidateQueries({ queryKey: checkoutQuery(order.orderId).queryKey })
    } else if (code === 'PAYMENT_METHOD_UNAVAILABLE' || code === 'PRICE_UNAVAILABLE') {
      await invalidatePrices(queryClient)
      enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
    } else if (!(await dropGone())) {
      enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
    }
  }

  const submit = async () => {
    setChangedTotal(null)
    setGoneNotice([])
    setGatewayDown(false)
    setCreditChanged(false)
    setTendersChanged(false)
    cards.clearNotes()
    setChecking(true)
    try {
      const quote = await queryClient.query(priceQuery(cards.request))
      const expectedMinor = creditDrawOf(quote.checkout, creditOn)
      const { discountCode, voucherCode } = tenders.choice
      const voucherSpent = voucherCode !== null && (quote.voucher?.amountMinor ?? 0) > 0
      const choices = {
        addOns: Object.entries(chosenAddOns(getValues('addOns'))).flatMap(([bookingId, addOns]) =>
          addOns.map((addOn) => ({ bookingId, ...addOn })),
        ),
        expectedFingerprint: quote.fingerprint,
        acceptTermsVersion: termsVersion,
        ...(cards.chosen && {
          benefitCards: {
            ...cards.chosen,
            expectedRemainderMinor: quote.benefit?.remainderMinor ?? quote.totalMinor,
          },
        }),
        ...(expectedMinor > 0 && { credit: { expectedMinor } }),
        ...(discountCode !== null && { discountCode }),
        ...(voucherSpent && { voucherCode }),
        ...(quote.pass && { pass: { passId: quote.pass.passId, expectedUses: quote.pass.usesNeeded } }),
        ...((discountCode !== null || voucherSpent || quote.pass) && { expectedRemainderMinor: quote.remainderMinor }),
      }
      if (method.channel) {
        const { redirectUrl } = await pay.mutateAsync({
          orderId: order.orderId,
          data: { ...choices, channel: method.channel },
        })
        storeChoice({
          orderId: order.orderId,
          method: method.channel,
          cards: cards.chosen,
          passId: tenders.choice.passId,
          credit: creditOn,
          addOns: getValues('addOns'),
        })
        onSettle({ paying: true })
        leavePage(redirectUrl)
        return
      }
      const confirmed = await confirm.mutateAsync({
        orderId: order.orderId,
        data: {
          ...choices,
          remainder: remainderOf(quote, creditOn),
        },
      })
      queryClient.setQueryData(getMyOrdersGetQueryKey(order.orderId), confirmed)
      refreshMoney()
      void queryClient.invalidateQueries({ queryKey: getMyHoldingsGetMineQueryKey() })
      onSettle({ confirmedAt: new Date().toISOString() })
    } catch (error) {
      await fail(error)
    } finally {
      setChecking(false)
    }
  }

  return { submit, termsVersion, changedTotal, gone, goneNotice, gatewayDown, creditChanged, tendersChanged, checking }
}
