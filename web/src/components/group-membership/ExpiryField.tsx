import { type Control, Controller } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'
import { DatePickerField } from 'src/components/date/DatePickerField'

import type { GrantValues } from './grant.schema'

type ExpiryFieldProps = { control: Control<GrantValues>; label: string; today: string }

// The document's expiry of a grant (G-C6 "Doklad platí do", "Prodloužit do"; VerifyDocumentDialog "Doklad platí do"): a
// day from the centre's today on.
export const ExpiryField = ({ control, label, today }: ExpiryFieldProps) => {
  const { t } = useTranslation()
  const { timezone } = useCentre()
  return (
    <Controller
      name="validUntil"
      control={control}
      render={({ field, fieldState }) => (
        <DatePickerField
          label={label}
          value={field.value}
          onChange={field.onChange}
          minDate={today}
          timezone={timezone}
          onSurface
          error={fieldState.error?.message && t(fieldState.error.message)}
        />
      )}
    />
  )
}
