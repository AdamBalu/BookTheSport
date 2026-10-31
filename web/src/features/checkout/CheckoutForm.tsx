import { useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { Trans, useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { useQueryClient } from '@tanstack/react-query'

import { useBookingsConfirm } from 'src/api/endpoints/bookings/bookings'
import { getMyOrdersGetQueryKey } from 'src/api/endpoints/my-bookings/my-bookings'
import { useMoney } from 'src/centre/useMoney'
import { invalidateAvailability } from 'src/common/invalidateAvailability'
import { InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'

import { BenefitCardsField } from './BenefitCardsField'
import { BookingSummaryCard } from './BookingSummaryCard'
import { type Checkout, goneAddOns, priceQuery } from './checkout.queries'
import { checkoutSchema, type CheckoutValues, chosenAddOns } from './checkout.schema'
import { CheckoutActions } from './CheckoutActions'
import { CheckoutStateCard } from './CheckoutStateCard'
import { CheckoutTitle } from './CheckoutTitle'
import { FormPage, MainColumn, Page, SideCard } from './CheckoutView.styles'
import { HoldCountdown } from './HoldCountdown'
import { OrderAddOnsLists } from './OrderAddOnsLists'
import { PaymentMethods } from './PaymentMethods'
import { PriceSummary } from './PriceSummary'
import { TermsConsent } from './TermsConsent'
import { useCheckoutCards } from './useCheckoutCards'
import { useHoldClock } from './useHoldClock'

type CheckoutFormProps = {
  checkout: Checkout
  pickerTo: string
  onSettle: (change: Partial<Checkout>) => void
  onLeave: () => void
}

const goneKey = (bookingId: string, addOnId: string) => `${bookingId}:${addOnId}`

// screen-booking-checkout for a held order (§18): its courts, add-ons per court (G17), the reception or benefit cards
// (G13, G-B3–G-B7), the re-consent (G16), the order total gliding to each quote and "Potvrdit rezervaci"; a changed
// price or coverage (G14, G39, G-B5) and the hold running out (G15, G40).
export const CheckoutForm = ({ checkout, pickerTo, onSettle, onLeave }: CheckoutFormProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const queryClient = useQueryClient()
  const { enqueueSnackbar } = useSnackbar()
  const { order } = checkout
  const courts = order.bookings.length
  const left = useHoldClock(checkout.deadline)
  const { control, handleSubmit, setValue, getValues } = useForm<CheckoutValues>({
    resolver: zodResolver(checkoutSchema),
    defaultValues: { addOns: {}, acceptTerms: false },
  })
  const accepted = useWatch({ control, name: 'acceptTerms' })
  const chosen = chosenAddOns(useWatch({ control, name: 'addOns' }))
  const cards = useCheckoutCards(order, chosen)
  const { request, price } = cards
  const [termsVersion, setTermsVersion] = useState(order.termsConsent?.version ?? null)
  const [changedTotal, setChangedTotal] = useState<number | null>(null)
  const [gone, setGone] = useState<string[]>([])
  const [goneNotice, setGoneNotice] = useState<string[]>([])
  const [checking, setChecking] = useState(false)
  const confirm = useBookingsConfirm()

  const dropGone = async () => {
    const removed = await goneAddOns(queryClient, order, chosen)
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
    if (code === 'PRICE_CHANGED') {
      setChangedTotal(Number(apiErrorDetails(error)[0]))
      await queryClient.invalidateQueries({ queryKey: priceQuery(request).queryKey })
    } else if (code === 'HOLD_EXPIRED' || code === 'BOOKING_NOT_HELD') {
      onSettle({ deadline: 0 })
    } else if (code === 'TERMS_CONSENT_REQUIRED') {
      setTermsVersion(Number(apiErrorDetails(error)[0]))
      setValue('acceptTerms', false)
    } else if (!(await dropGone())) {
      enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
    }
  }

  const onConfirm = handleSubmit(async () => {
    setChangedTotal(null)
    setGoneNotice([])
    cards.clearNotes()
    setChecking(true)
    try {
      const quote = await queryClient.query(priceQuery(request))
      const confirmed = await confirm.mutateAsync({
        orderId: order.orderId,
        data: {
          remainder: 'pay_later',
          addOns: Object.entries(chosen).flatMap(([bookingId, addOns]) =>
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
        },
      })
      queryClient.setQueryData(getMyOrdersGetQueryKey(order.orderId), confirmed)
      invalidateAvailability(queryClient)
      onSettle({ confirmed: true })
    } catch (error) {
      await fail(error)
    } finally {
      setChecking(false)
    }
  })

  if (left === 0)
    return (
      <Page>
        <CheckoutTitle onBack={onLeave} to={pickerTo} />
        <MainColumn>
          <BookingSummaryCard order={order} lines={price.lines} off />
        </MainColumn>
        <SideCard>
          <HoldCountdown left={0} courts={courts} />
          <CheckoutStateCard
            title={t('checkout.expiredTitle')}
            message={t('checkout.expiredBody', { count: courts })}
            to={pickerTo}
            onLeave={onLeave}
          />
        </SideCard>
      </Page>
    )

  if (cards.noMethod)
    return (
      <Page>
        <CheckoutTitle onBack={onLeave} to={pickerTo} />
        <MainColumn>
          <BookingSummaryCard order={order} lines={price.lines} off />
        </MainColumn>
        <SideCard>
          <HoldCountdown left={left} courts={courts} />
          <CheckoutStateCard message={t('checkout.prepay')} to={pickerTo} onLeave={onLeave} />
        </SideCard>
      </Page>
    )

  return (
    <FormPage noValidate onSubmit={(event) => void onConfirm(event)}>
      <CheckoutTitle onBack={onLeave} to={pickerTo} />
      <MainColumn>
        <BookingSummaryCard order={order} lines={price.lines} />
        <Controller
          control={control}
          name="addOns"
          render={({ field }) => (
            <OrderAddOnsLists
              order={order}
              gone={gone}
              value={field.value}
              lines={price.lines}
              onChange={field.onChange}
            >
              {goneNotice.length > 0 && (
                <Notice tone="caution" role="status">
                  <InfoIcon />
                  <span>{t('checkout.addOnsGone', { count: goneNotice.length, names: goneNotice.join(', ') })}</span>
                </Notice>
              )}
            </OrderAddOnsLists>
          )}
        />
        <PaymentMethods
          atDesk={cards.atDesk}
          offers={cards.offers}
          cardsChosen={cards.chosen !== null}
          onDesk={() => {
            cards.choose(null)
          }}
          onCards={cards.pick}
        >
          {cards.goneName !== null && (
            <Notice tone="caution" role="status">
              <InfoIcon />
              <span>
                {t(cards.atDesk ? 'checkout.benefit.gone' : 'checkout.benefit.goneOther', { name: cards.goneName })}
              </span>
            </Notice>
          )}
        </PaymentMethods>
        {cards.chosen && (
          <BenefitCardsField
            order={order}
            offers={cards.offers}
            chosen={cards.chosen}
            benefit={cards.benefit}
            onChange={cards.choose}
            onPick={cards.pick}
          />
        )}
      </MainColumn>
      <SideCard>
        <HoldCountdown left={left} courts={courts} />
        {changedTotal !== null && (
          <Notice tone="caution" role="status">
            <InfoIcon />
            <span>
              <Trans
                i18nKey="checkout.priceChanged"
                values={{ price: money(changedTotal) }}
                components={{ b: <b /> }}
              />
            </span>
          </Notice>
        )}
        {cards.change && cards.benefit && (
          <Notice tone="caution" role="status">
            <InfoIcon />
            <span>
              <Trans
                i18nKey={cards.change === 'less' ? 'checkout.benefit.coverageLess' : 'checkout.benefit.coverageMore'}
                values={{ price: money(cards.benefit.remainderMinor) }}
                components={{ b: <b /> }}
              />
            </span>
          </Notice>
        )}
        <PriceSummary order={order} price={price} benefit={cards.benefit} />
        {termsVersion !== null && <TermsConsent control={control} />}
        <CheckoutActions
          benefit={cards.benefit}
          prepayRefused={cards.prepayRefused}
          loading={checking}
          disabled={cards.waiting || (termsVersion !== null && !accepted)}
        />
      </SideCard>
    </FormPage>
  )
}
