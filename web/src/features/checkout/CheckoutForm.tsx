import { useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { Trans, useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { HoldCountdown } from 'src/components/hold/HoldCountdown'
import { useHoldClock } from 'src/components/hold/useHoldClock'
import { InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { FormPage, MainColumn, SideCard } from 'src/components/payment/Checkout.styles'
import { CheckoutTitle } from 'src/components/payment/CheckoutTitle'
import { TermsConsent } from 'src/components/payment/TermsConsent'
import { useCheckoutMethod } from 'src/components/payment/useCheckoutMethod'
import { errorMessageKey } from 'src/utils/apiError'

import { BenefitCardsField } from './BenefitCardsField'
import { BookingSummaryCard } from './BookingSummaryCard'
import { storedChoice } from './checkout.choice'
import { type Checkout, creditDrawOf, payableMethods } from './checkout.queries'
import { checkoutSchema, type CheckoutValues, chosenAddOns } from './checkout.schema'
import { CheckoutActions } from './CheckoutActions'
import { CheckoutNotes } from './CheckoutNotes'
import { CheckoutOffPage } from './CheckoutOffPage'
import { CodeField } from './CodeField'
import { CreditTile } from './CreditTile'
import { OrderAddOnsLists } from './OrderAddOnsLists'
import { PassTiles } from './PassTiles'
import { PaymentMethods } from './PaymentMethods'
import { PriceSummary } from './PriceSummary'
import { RemainderMethods } from './RemainderMethods'
import { useCheckoutCards } from './useCheckoutCards'
import { useCheckoutSubmit } from './useCheckoutSubmit'
import { useCheckoutTenders } from './useCheckoutTenders'

type CheckoutFormProps = {
  checkout: Checkout
  pickerTo: string
  onSettle: (change: Partial<Checkout>) => void
  onLeave: () => void
}

// screen-booking-checkout for a held order (§18, G-P1): its courts, add-ons per court (G17), the method, the reception
// or benefit cards (G13, G-B3–G-B7), the re-consent (G16), the order total gliding to each quote and the button; a
// changed price or coverage (G14, G39, G-B5), the gateway down or the attempts used up (G-P1), the hold running out
// (G15, G40); credit's tile, what it leaves and a figure that moved (G-KC3); the pass tiles, the code field and what they
// leave (G-V8). Back from the gateway the page opens on the choice it left with, its codes typed again. The quote decides
// every figure: `remainderMinor` is what the discount, the cards, the pass and the voucher leave.
export const CheckoutForm = ({ checkout, pickerTo, onSettle, onLeave }: CheckoutFormProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const { voucherCodes } = useCentre().offers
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
  const tenders = useCheckoutTenders(order.activity.id, stored?.passId ?? null)
  const cards = useCheckoutCards(order, chosen, stored?.cards ?? null, creditOn, tenders.choice)
  if (cards.quoteError) tenders.quoteRefused(cards.quoteError)
  const { price, benefit } = cards
  const tendered = price.pass !== null || price.voucher !== null
  const passOffers = price.checkout?.passOffers ?? []
  const voucherAccepted = price.checkout?.voucherAccepted ?? false
  const offer = price.checkout?.credit ?? null
  const creditShown = offer !== null && price.remainderMinor > 0 && (offer.drawMinor > 0 || offer.spendableMinor === 0)
  const drawMinor = creditDrawOf(price.checkout, creditOn)
  const methods = payableMethods(price.checkout, creditOn)
  const creditWhole = methods.includes('credit')
  const nothingLeft = methods.includes('none') && price.remainderMinor === 0
  // A pass just tapped that covers the whole order counts at once, before the new quote answers: otherwise the old
  // method stays ticked beside it for that moment.
  const passTapped = tenders.choice.passId
  const passCoversAllSoon =
    passTapped !== null &&
    price.pass?.passId !== passTapped &&
    passOffers.some(({ passId, remainderMinor }) => passId === passTapped && remainderMinor === 0)
  const method = useCheckoutMethod(
    creditWhole || nothingLeft || passCoversAllSoon ? [] : methods,
    stored?.method ?? null,
  )
  const submit = useCheckoutSubmit({ checkout, cards, method, tenders, creditOn, getValues, setValue, onSettle })
  const { termsVersion, changedTotal, goneNotice } = submit
  const restMinor = price.remainderMinor - drawMinor
  const asleep = !cards.chosen && methods.length === 0
  const restRefused = drawMinor > 0 && asleep
  const passCoversAll = (price.pass !== null && nothingLeft) || passCoversAllSoon
  const coveringPassId = passCoversAllSoon ? passTapped : price.pass?.passId
  const heldOnline = payableMethods(order.price.checkout).includes('gateway')

  if (left === 0)
    return (
      <CheckoutOffPage
        order={order}
        lines={price.lines}
        left={0}
        title={t('checkout.expiredTitle')}
        message={t('checkout.expiredBody', { count: courts })}
        to={pickerTo}
        onLeave={onLeave}
      />
    )

  if (cards.unpriced)
    return (
      <CheckoutOffPage
        order={order}
        lines={null}
        left={left}
        title={t('checkout.unpricedTitle')}
        message={t('errors.PRICE_UNAVAILABLE')}
        to={pickerTo}
        onLeave={onLeave}
      />
    )

  if (cards.noMethod)
    return (
      <CheckoutOffPage
        order={order}
        lines={price.lines}
        left={left}
        message={t('checkout.prepay')}
        to={pickerTo}
        onLeave={onLeave}
      />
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
        <CheckoutNotes
          attemptsUsed={method.attemptsUsed}
          atDesk={method.atDesk}
          creditChanged={submit.creditChanged}
          tendersChanged={submit.tendersChanged}
          noWay={asleep && drawMinor === 0 && (restMinor > 0 || !tendered) && passOffers.length === 0}
          passWaits={asleep && drawMinor === 0 && !tendered && passOffers.length > 0}
          tendered={tendered}
          restMinor={restMinor}
          voucherAccepted={voucherAccepted && voucherCodes}
        />
        <PaymentMethods
          method={method}
          atDesk={cards.atDesk}
          onlineHeld={heldOnline}
          offers={passCoversAll ? [] : cards.offers}
          cardsChosen={cards.chosen !== null}
          onLeaveCards={() => {
            cards.choose(null)
          }}
          onCards={(picked) => {
            tenders.leavePass()
            cards.pick(picked)
          }}
          passes={
            passOffers.length > 0 ? (
              <PassTiles
                offers={passCoversAll ? passOffers.filter(({ passId }) => passId === coveringPassId) : passOffers}
                chosen={tenders.choice.passId}
                onToggle={(passId) => {
                  if (tenders.togglePass(passId)) cards.choose(null)
                }}
              />
            ) : null
          }
          credit={
            creditShown ? (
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
          {tenders.passGone && (
            <Notice tone="caution" role="status">
              <InfoIcon />
              <span>{t('errors.PASS_NOT_APPLICABLE')}</span>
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
            onLeave={
              heldOnline
                ? () => {
                    cards.choose(null)
                  }
                : undefined
            }
          />
        )}
        {cards.chosen && method.channels.length > 0 && benefit && benefit.remainderMinor > 0 && (
          <RemainderMethods method={method} amountMinor={restMinor} stacked={creditShown} />
        )}
        <CodeField tenders={tenders} price={price} voucherAccepted={voucherAccepted} passCovers={passCoversAll} />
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
          credit={drawMinor > 0 && (!creditWhole || tendered) ? { drawMinor, restMinor } : null}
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
        {cards.quoteFailed && (
          <>
            <Notice tone="caution" role="status">
              <InfoIcon />
              <span>{t(errorMessageKey(cards.quoteError, 'common.error.retryLater'))}</span>
            </Notice>
            <Button variant="outlined" fullWidth onClick={cards.retryQuote}>
              {t('checkout.retry')}
            </Button>
          </>
        )}
        <CheckoutActions
          benefit={benefit}
          payMinor={method.channel ? restMinor : null}
          credit={drawMinor > 0 ? { drawMinor, restMinor, whole: creditWhole } : null}
          quiet={!cards.chosen && (nothingLeft || asleep)}
          prepayRefused={cards.prepayRefused}
          newSelection={
            method.attemptsUsed && method.chosen === null && !creditWhole ? { to: pickerTo, onLeave } : null
          }
          loading={submit.checking}
          disabled={!(cards.answered || cards.addOnRefused) || asleep || (termsVersion !== null && !accepted)}
        />
      </SideCard>
    </FormPage>
  )
}
