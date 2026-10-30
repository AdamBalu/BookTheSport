import { type Control, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { PhoneHolderNotice } from 'src/components/customer-search/PhoneHolderNotice'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'

import type { NewBookingValues } from './newBooking.schema'
import type { PickedCustomer } from 'src/components/customer-search/useCustomerSearch'

type WalkInFieldsProps = { control: Control<NewBookingValues>; onPick: (customer: PickedCustomer) => void }

// The walk-in (G-R14, D4): Jméno, Příjmení, Telefon. A phone another profile of the centre already has (the search
// parses a local number too) shows the notice; "Vybrat" books that customer instead of creating a profile.
export const WalkInFields = ({ control, onPick }: WalkInFieldsProps) => {
  const { t } = useTranslation()
  const phone = useWatch({ control, name: 'walkIn.phone' })
  return (
    <>
      <Grid2 stackOnPhone>
        <FormTextField
          control={control}
          name="walkIn.firstName"
          label={t('receptionBooking.new.firstName')}
          autoComplete="off"
          onSurface
        />
        <FormTextField
          control={control}
          name="walkIn.lastName"
          label={t('receptionBooking.new.lastName')}
          autoComplete="off"
          onSurface
        />
      </Grid2>
      <FormTextField
        control={control}
        name="walkIn.phone"
        type="tel"
        inputMode="tel"
        label={t('receptionBooking.new.phone')}
        autoComplete="off"
        onSurface
      />
      <PhoneHolderNotice phone={phone} actionLabel={t('receptionBooking.new.pickHolder')} onPick={onPick} />
      <Typography variant="caption" component="p">
        {t('receptionBooking.new.walkInNote')}
      </Typography>
    </>
  )
}
