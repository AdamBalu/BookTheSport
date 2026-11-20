import { Children, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { ChoiceGroup, type ChoiceOption } from 'src/components/form/ChoiceGroup'
import { CashIcon, TagIcon } from 'src/components/icons/icons'
import { CollapseAway } from 'src/components/motion/CollapseAway'
import { Section } from 'src/components/payment/Checkout.styles'
import { useMethodOptions } from 'src/components/payment/useMethodOptions'

import type { CheckoutMethod } from './checkout.choice'
import type { ReactNode } from 'react'
import type { BookingBenefitOfferDto } from 'src/api/model'
import type { CheckoutMethodState } from 'src/components/payment/useCheckoutMethod'

const PAY_AT_DESK = 'pay_later'
const CARDS = 'benefit'

type PaymentMethodsProps = {
  method: CheckoutMethodState
  atDesk: boolean
  onlineHeld: boolean
  offers: BookingBenefitOfferDto[]
  cardsChosen: boolean
  onLeaveCards: () => void
  onCards: (offer: BookingBenefitOfferDto) => void
  passes?: ReactNode
  credit?: ReactNode
  children?: ReactNode
}

// G-P1: the online tiles and the desk, from `remainderMethods` only, with the benefit method beside them under the
// provider's name, or as "Benefitní karta" when there are several to pick from (G-B3, G-B7). With cards chosen the
// remainder has its own group below (`RemainderMethods`), so here the tile stands alone and another tap takes the cards
// off; before Payments, and where a centre has no gateway, the way back is the desk tile. A customer who must prepay has
// only the benefit method (G-B4).
// `credit`: its tile above them, with no tiles beneath when it covers everything (G-KC3). `passes`: their tiles on top,
// with the benefit method right under them, since one tap picks one of them (G-V8). Under a credit tile the methods
// stack. `children`: what happened to a method (G-B5). With nothing to choose, as when a voucher covers everything, the
// block goes.
export const PaymentMethods = ({
  method,
  atDesk,
  onlineHeld,
  offers,
  cardsChosen,
  onLeaveCards,
  onCards,
  passes,
  credit,
  children,
}: PaymentMethodsProps) => {
  const { t } = useTranslation()
  const headingId = useId()
  const methodOptions = useMethodOptions(method)
  const [first] = offers
  const single = offers.length === 1 ? first : undefined
  const cardsOption: ChoiceOption[] = first
    ? [
        {
          value: CARDS,
          title: single ? single.providerName : t('checkout.benefit.method'),
          caption: single ? t('checkout.benefit.perCard', { minutes: single.minutesPerCard }) : null,
          icon: <TagIcon />,
        },
      ]
    : []
  const deskWayBack: ChoiceOption[] =
    atDesk && !onlineHeld
      ? [{ value: PAY_AT_DESK, title: t('checkout.payAtDesk'), caption: null, icon: <CashIcon /> }]
      : []
  const options = cardsChosen
    ? [...deskWayBack, ...cardsOption]
    : passes
      ? [...cardsOption, ...methodOptions]
      : [...methodOptions, ...cardsOption]
  if (!passes && !credit && options.length === 0 && Children.count(Children.toArray(children)) === 0) return null
  return (
    <Section aria-labelledby={headingId}>
      <Typography id={headingId} variant="subtitle1" component="h2">
        {t('checkout.payment')}
      </Typography>
      {passes}
      {credit}
      <CollapseAway shown={options.length > 0}>
        <ChoiceGroup
          name="remainder"
          label={t('checkout.payment')}
          srOnlyLabel
          raised
          stacked={Boolean(credit)}
          stackOnPhone
          spanOdd
          options={options}
          value={cardsChosen ? CARDS : method.chosen}
          onChange={(value) => {
            if (value === CARDS) {
              if (first) onCards(first)
              return
            }
            onLeaveCards()
            method.choose(value as CheckoutMethod)
          }}
          onReselect={cardsChosen && onlineHeld ? onLeaveCards : undefined}
        />
      </CollapseAway>
      {children}
    </Section>
  )
}
