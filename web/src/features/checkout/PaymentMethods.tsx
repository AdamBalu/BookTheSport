import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { ChoiceGroup } from 'src/components/form/ChoiceGroup'
import { CashIcon } from 'src/components/icons/icons'

import { Section } from './CheckoutView.styles'

import type { RemainderMethod } from 'src/api/model'

const PAY_AT_DESK: RemainderMethod = 'pay_later'

// G13 (D2): before Payments the one method is paying at the reception, shown selected; later cards add theirs.
export const PaymentMethods = () => {
  const { t } = useTranslation()
  const headingId = useId()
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
        options={[{ value: PAY_AT_DESK, title: t('checkout.payAtDesk'), caption: null, icon: <CashIcon /> }]}
        value={PAY_AT_DESK}
        onChange={() => undefined}
      />
    </Section>
  )
}
