import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { ChoiceGroup } from 'src/components/form/ChoiceGroup'
import { CashIcon, TagIcon } from 'src/components/icons/icons'

import { Section } from './CheckoutView.styles'

import type { ReactNode } from 'react'
import type { BookingBenefitOfferDto, RemainderMethod } from 'src/api/model'

const PAY_AT_DESK: RemainderMethod = 'pay_later'
const CARDS = 'benefit'

type PaymentMethodsProps = {
  atDesk: boolean
  offers: BookingBenefitOfferDto[]
  cardsChosen: boolean
  onDesk: () => void
  onCards: (offer: BookingBenefitOfferDto) => void
  children?: ReactNode
}

// G13 (D2): before Payments the reception is the one way to settle a remainder. The benefit method stands beside it
// under the provider's name, or as "Benefitní karta" when there are several to pick from (G-B3, G-B7); a customer who
// must prepay has only the benefit method (G-B4). `children`: what happened to a method (G-B5).
export const PaymentMethods = ({ atDesk, offers, cardsChosen, onDesk, onCards, children }: PaymentMethodsProps) => {
  const { t } = useTranslation()
  const headingId = useId()
  const [first] = offers
  const single = offers.length === 1 ? first : undefined
  return (
    <Section aria-labelledby={headingId}>
      <Typography id={headingId} variant="subtitle1" component="h2">
        {t('checkout.payment')}
      </Typography>
      <ChoiceGroup
        name="remainder"
        label={t('checkout.payment')}
        srOnlyLabel
        raised
        stackOnPhone
        options={[
          ...(atDesk
            ? [{ value: PAY_AT_DESK, title: t('checkout.payAtDesk'), caption: null, icon: <CashIcon /> }]
            : []),
          ...(first
            ? [
                {
                  value: CARDS,
                  title: single ? single.providerName : t('checkout.benefit.method'),
                  caption: single ? t('checkout.benefit.perCard', { minutes: single.minutesPerCard }) : null,
                  icon: <TagIcon />,
                },
              ]
            : []),
        ]}
        value={cardsChosen ? CARDS : PAY_AT_DESK}
        onChange={(method) => {
          if (method === PAY_AT_DESK) onDesk()
          else if (first) onCards(first)
        }}
      />
      {children}
    </Section>
  )
}
