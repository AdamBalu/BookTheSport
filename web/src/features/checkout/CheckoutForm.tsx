import { useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { Trans, useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'

import { useMoney } from 'src/centre/useMoney'
import { HoldCountdown } from 'src/components/hold/HoldCountdown'
import { useHoldClock } from 'src/components/hold/useHoldClock'
import { InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { FormPage, MainColumn, Page, SideCard } from 'src/components/payment/Checkout.styles'
import { CheckoutTitle } from 'src/components/payment/CheckoutTitle'
import { TermsConsent } from 'src/components/payment/TermsConsent'
import { useCheckoutMethod } from 'src/components/payment/useCheckoutMethod'

import { BenefitCardsField } from './BenefitCardsField'
import { BookingSummaryCard } from './BookingSummaryCard'
import { storedChoice } from './checkout.choice'
import { type Checkout, creditDrawOf, payableMethods } from './checkout.queries'
import { checkoutSchema, type CheckoutValues, chosenAddOns } from './checkout.schema'
import { CheckoutActions } from './CheckoutActions'
import { CheckoutStateCard } from './CheckoutStateCard'
import { CreditTile } from './CreditTile'
import { OrderAddOnsLists } from './OrderAddOnsLists'
import { PaymentMethods } from './PaymentMethods'
import { PriceSummary } from './PriceSummary'
import { RemainderMethods } from './RemainderMethods'
import { useCheckoutCards } from './useCheckoutCards'
import { useCheckoutSubmit } from './useCheckoutSubmit'

type CheckoutFormProps = {
  checkout: Checkout
  pickerTo: string
  onSettle: (change: Partial<Checkout>) => void
  onLeave: () => void
}

// screen-booking-checkout for a held order (§18, G-P1): its courts, add-ons per court (G17), the method, the reception
// or benefit cards (G13, G-B3–G-B7), the re-consent (G16), the order total gliding to each quote and the button; a
// changed price or coverage (G14, G39, G-B5), the gateway down or the attempts used up (G-P1), the hold running out
// (G15, G40); credit's tile, what it leaves and a figure that moved (G-KC3). Back from the gateway the page opens on the
// choice it left with.
export const CheckoutForm = ({ checkout, pickerTo, onSettle, onLeave }: CheckoutFormProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const { order } = checkout
  const courts = order.bookings.length
  const left = useHoldClock(checkout.deadline)
  const [stored] = useState(() => storedChoice(order.orderId))
  const { control, handleSubmit, setValue, getValues } = useForm<CheckoutValues>({
    resolver: zodResolver(checkoutSchema),
    defaultValues: { addOns: stored?.addOns ?? {}, acceptTerms: false },
  })
  const accepted = useWatch({ control, name: 'acceptTerms' })
  const chosen = chosenAddOns(useWatch({ control, name: 'addOns' }))
  const [creditOn, setCreditOn] = useState(stored?.credit ?? true)
  const cards = useCheckoutCards(order, chosen, stored?.cards ?? null, creditOn)
  const { price, benefit } = cards
  const offer = price.checkout?.credit ?? null
  const drawMinor = creditDrawOf(price.checkout, creditOn)
  const methods = payableMethods(price.checkout, creditOn)
  const creditWhole = methods.includes('credit')
  const method = useCheckoutMethod(creditWhole ? [] : methods, stored?.method ?? null)
  const submit = useCheckoutSubmit({ checkout, cards, method, creditOn, getValues, setValue, onSettle })
  const { termsVersion, changedTotal, goneNotice } = submit
  const remainderMinor = benefit ? benefit.remainderMinor : price.totalMinor
  const restMinor = remainderMinor - drawMinor
  const restRefused = drawMinor > 0 && !cards.chosen && methods.length === 0
  const heldOnline = payableMethods(order.price.checkout).includes('gateway')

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
    <FormPage noValidate onSubmit={(event) => void handleSubmit(submit.submit)(event)}>
      <CheckoutTitle onBack={onLeave} to={pickerTo} />
      <MainColumn>
        <BookingSummaryCard order={order} lines={price.lines} />
        <Controller
          control={control}
          name="addOns"
          render={({ field }) => (
            <OrderAddOnsLists
              order={order}
              gone={submit.gone}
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
        {method.attemptsUsed && (
          <Notice tone="caution" role="status">
            <InfoIcon />
            <span>{t(method.atDesk ? 'checkout.attemptsUsedDesk' : 'checkout.attemptsUsed')}</span>
          </Notice>
        )}
        {submit.creditChanged && (
          <Notice tone="caution" role="status">
            <InfoIcon />
            <span>{t('errors.CREDIT_CHANGED')}</span>
          </Notice>
        )}
        <PaymentMethods
          method={method}
          atDesk={cards.atDesk}
          onlineHeld={heldOnline}
          offers={cards.offers}
          cardsChosen={cards.chosen !== null}
          onLeaveCards={() => {
            cards.choose(null)
          }}
          onCards={cards.pick}
          credit={
            offer && (offer.drawMinor > 0 || offer.spendableMinor === 0) ? (
              <CreditTile
                credit={offer}
                on={creditOn}
                locked={payableMethods(price.checkout).length === 0}
                onChange={setCreditOn}
              />
            ) : null
          }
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
            benefit={benefit}
            onChange={cards.choose}
            onPick={cards.pick}
          />
        )}
        {cards.chosen && method.channels.length > 0 && benefit && benefit.remainderMinor > 0 && (
          <RemainderMethods method={method} amountMinor={restMinor} />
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
        {cards.change && benefit && (
          <Notice tone="caution" role="status">
            <InfoIcon />
            <span>
              <Trans
                i18nKey={cards.change === 'less' ? 'checkout.benefit.coverageLess' : 'checkout.benefit.coverageMore'}
                values={{ price: money(benefit.remainderMinor) }}
                components={{ b: <b /> }}
              />
            </span>
          </Notice>
        )}
        <PriceSummary
          order={order}
          price={price}
          benefit={benefit}
          credit={drawMinor > 0 && !creditWhole ? { drawMinor, restMinor } : null}
        />
        {termsVersion !== null && <TermsConsent control={control} name="acceptTerms" />}
        {submit.gatewayDown && (
          <Notice tone="caution" role="status">
            <InfoIcon />
            <span>{t(method.atDesk ? 'checkout.gatewayDownDesk' : 'checkout.gatewayDown')}</span>
          </Notice>
        )}
        {restRefused && (
          <Notice tone="caution" role="status">
            <InfoIcon />
            <span>{t('checkout.credit.restRefused', { price: money(restMinor) })}</span>
          </Notice>
        )}
        <CheckoutActions
          benefit={benefit}
          payMinor={method.channel ? restMinor : null}
          credit={drawMinor > 0 ? { drawMinor, restMinor, whole: creditWhole } : null}
          prepayRefused={cards.prepayRefused}
          newSelection={
            method.attemptsUsed && method.chosen === null && !creditWhole ? { to: pickerTo, onLeave } : null
          }
          loading={submit.checking}
          disabled={
            cards.waiting ||
            restRefused ||
            ((method.channel !== null || drawMinor > 0) && !cards.answered) ||
            (termsVersion !== null && !accepted)
          }
        />
      </SideCard>
    </FormPage>
  )
}
