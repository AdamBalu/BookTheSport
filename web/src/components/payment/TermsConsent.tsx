import { Trans, useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { SelectableCard } from 'src/components/form/SelectableCard'
import { ShowTermsButton } from 'src/components/ShowTermsButton'

import { Section } from './Checkout.styles'

import type { Control, FieldPath, FieldValues } from 'react-hook-form'

// G16: the centre's terms changed since the customer's last consent; the confirmation records the new one.
export const TermsConsent = <T extends FieldValues>({ control, name }: { control: Control<T>; name: FieldPath<T> }) => {
  const { t } = useTranslation()
  const centre = useCentre()
  return (
    <Section>
      <Typography variant="caption" component="p">
        {t('checkout.termsChanged')}
      </Typography>
      <SelectableCard control={control} name={name}>
        <Trans i18nKey="checkout.termsAccept" components={{ b: <b />, centre: <span>{centre.name}</span> }} />
      </SelectableCard>
      <ShowTermsButton />
    </Section>
  )
}
