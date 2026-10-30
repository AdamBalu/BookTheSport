import { useId } from 'react'
import { type Control, Controller, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { activitiesUpdateBodyOfferedMinutesMax } from 'src/api/zod/catalogue/catalogue.zod'
import { ErrorText, Field, Label } from 'src/components/form/FormTextField.styles'
import { PillChip } from 'src/components/PillChip.styles'

import { lengthsBetween } from './catalogue.format'
import { LengthChips } from './ResourcesView.styles'

import type { ActivitySettingsValues } from './activitySettings.schema'

// G1 "Nabízené délky": one pill per slot multiple from the shortest to the longest booking, several may be marked
// (a short fixed set, so chips), kept sorted so marking a length off and on again is no change. At the api's
// maximum the unmarked ones rest disabled.
export const OfferedLengthsField = ({ control }: { control: Control<ActivitySettingsValues> }) => {
  const { t } = useTranslation()
  const labelId = useId()
  const hintId = useId()
  const [slot, min, max] = useWatch({ control, name: ['slotMinutes', 'minMinutes', 'maxMinutes'] })
  const lengths = lengthsBetween(Number(slot), Number(min), Number(max))
  return (
    <Controller
      name="offeredMinutes"
      control={control}
      render={({ field, fieldState }) => {
        const full = field.value.length >= activitiesUpdateBodyOfferedMinutesMax
        return (
          <Field>
            <Label as="span" id={labelId}>
              {t('catalogue.granularity.offered')}
            </Label>
            <LengthChips role="group" aria-labelledby={labelId} aria-describedby={hintId}>
              {lengths.map((length) => {
                const on = field.value.includes(length)
                return (
                  <PillChip
                    key={length}
                    onSurface
                    aria-pressed={on}
                    disabled={!on && full}
                    onClick={() => {
                      field.onChange(
                        on
                          ? field.value.filter((value) => value !== length)
                          : [...field.value, length].sort((a, b) => a - b),
                      )
                    }}
                  >
                    {t('catalogue.minutes', { count: length })}
                  </PillChip>
                )
              })}
            </LengthChips>
            {fieldState.error?.message && <ErrorText role="alert">{t(fieldState.error.message)}</ErrorText>}
            <Typography id={hintId} variant="caption">
              {t('catalogue.granularity.offeredHint')}
            </Typography>
          </Field>
        )
      }}
    />
  )
}
