import { useId } from 'react'
import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { ErrorText, Field, Label } from 'src/components/form/FormTextField.styles'
import { PillChip } from 'src/components/PillChip.styles'

import { WEEKDAYS } from './band.schema'
import { DayChips } from './PriceListsView.styles'

type DayChipsFieldProps<T extends FieldValues> = {
  control: Control<T>
  weekdays: FieldPath<T>
  publicHoliday: FieldPath<T>
  hint?: string
}

// G4 and G5 "Dny": the weekday chips Po–Ne and "Svátky", several may be on (a short fixed set, so chips).
export const DayChipsField = <T extends FieldValues>({
  control,
  weekdays,
  publicHoliday,
  hint,
}: DayChipsFieldProps<T>) => {
  const { t } = useTranslation()
  const labelId = useId()
  return (
    <Field>
      <Label as="span" id={labelId}>
        {t('priceLists.band.days')}
      </Label>
      <Controller
        control={control}
        name={weekdays}
        render={({ field: days, fieldState }) => (
          <>
            <DayChips role="group" aria-labelledby={labelId}>
              {WEEKDAYS.map((day) => {
                const value = days.value as number[]
                const on = value.includes(day)
                return (
                  <PillChip
                    key={day}
                    onSurface
                    aria-pressed={on}
                    onClick={() => {
                      days.onChange(on ? value.filter((entry) => entry !== day) : [...value, day].sort((a, b) => a - b))
                    }}
                  >
                    {t(`pricing.weekday.${String(day)}`)}
                  </PillChip>
                )
              })}
              <Controller
                control={control}
                name={publicHoliday}
                render={({ field: holiday }) => (
                  <PillChip
                    onSurface
                    aria-pressed={holiday.value === true}
                    onClick={() => {
                      holiday.onChange(holiday.value !== true)
                    }}
                  >
                    {t('pricing.daySet.holidays')}
                  </PillChip>
                )}
              />
            </DayChips>
            {fieldState.error?.message && <ErrorText role="alert">{t(fieldState.error.message)}</ErrorText>}
          </>
        )}
      />
      {hint && <Typography variant="caption">{hint}</Typography>}
    </Field>
  )
}
