import { Trans, useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { SelectableCard } from 'src/components/form/SelectableCard'
import { ShowTermsButton } from 'src/components/ShowTermsButton'

import { Section } from './CheckoutView.styles'

import type { CheckoutValues } from './checkout.schema'
import type { Control } from 'react-hook-form'

// G16: the centre's terms changed since the customer's last consent; the confirmation records the new one.
export const TermsConsent = ({ control }: { control: Control<CheckoutValues> }) => {
  const { t } = useTranslation()
  const centre = useCentre()
  return (
    <Section>
      <Typography variant="caption" component="p">
        {t('checkout.termsChanged')}
      </Typography>
      <SelectableCard control={control} name="acceptTerms">
        <Trans i18nKey="checkout.termsAccept" components={{ b: <b />, centre: <span>{centre.name}</span> }} />
      </SelectableCard>
      <ShowTermsButton />
    </Section>
  )
}
