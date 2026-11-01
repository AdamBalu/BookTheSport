import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { ChoiceGroup } from 'src/components/form/ChoiceGroup'
import { Section } from 'src/components/payment/Checkout.styles'
import { useMethodOptions } from 'src/components/payment/useMethodOptions'

import type { CheckoutMethod } from './checkout.choice'
import type { CheckoutMethodState } from 'src/components/payment/useCheckoutMethod'

// G-P1: "Doplatek 185 Kč" under the chosen cards, paid online or at the desk (BEN-2).
export const RemainderMethods = ({
  method,
  amountMinor,
  stacked,
}: {
  method: CheckoutMethodState
  amountMinor: number
  stacked: boolean
}) => {
  const { t } = useTranslation()
  const money = useMoney()
  const headingId = useId()
  const options = useMethodOptions(method)
  const label = t('checkout.remainderOf', { price: money(amountMinor) })
  return (
    <Section aria-labelledby={headingId}>
      <Typography id={headingId} variant="subtitle1" component="h2">
        {label}
      </Typography>
      <ChoiceGroup
        name="card-remainder"
        label={label}
        srOnlyLabel
        raised
        stacked={stacked}
        stackOnPhone
        spanOdd
        options={options}
        value={method.chosen}
        onChange={(value) => {
          method.choose(value as CheckoutMethod)
        }}
      />
    </Section>
  )
}
