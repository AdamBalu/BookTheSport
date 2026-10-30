import { useId } from 'react'
import { type Control, Controller } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { DateRangePickerField } from 'src/components/date/DateRangePickerField'
import { ErrorText, Field, Label } from 'src/components/form/FormTextField.styles'

import { MomentRow, TimeInput } from './ClosureMomentField.styles'

import type { ClosureValues } from './closure.schema'
import type { RangeEdge } from 'src/components/date/dateRange'

type ClosureMomentFieldProps = {
  control: Control<ClosureValues>
  edge: RangeEdge
  start: string
  end: string
  onDates: (start: string, end: string) => void
  today: string
  timezone: string
}

const MOMENTS = {
  start: { time: 'startsAt', label: 'from' },
  end: { time: 'endsAt', label: 'to' },
} as const

// Od or Do of a closure (screen-admin-opening-hours "Uzavřít kurt"): the day from the range picker and the time typed
// beside it; under Do the hint that 24:00 ends a day. The time's error (an i18n key) spans the row.
export const ClosureMomentField = ({
  control,
  edge,
  start,
  end,
  onDates,
  today,
  timezone,
}: ClosureMomentFieldProps) => {
  const { t } = useTranslation()
  const id = useId()
  const { time, label } = MOMENTS[edge]
  return (
    <Controller
      name={time}
      control={control}
      render={({ field, fieldState }) => {
        const error = fieldState.error?.message
        const describedBy = [error && `${id}-error`, edge === 'end' && `${id}-hint`].filter(Boolean).join(' ')
        return (
          <Field role="group" aria-labelledby={`${id}-label`}>
            <Label as="span" id={`${id}-label`}>
              {t(`openingHours.closure.${label}`)}
            </Label>
            <MomentRow>
              <DateRangePickerField
                label={t(`openingHours.closure.${label}Date`)}
                title={t('components.date.choose')}
                hiddenLabel
                edge={edge}
                start={start}
                end={end}
                onApply={onDates}
                minDate={today}
                timezone={timezone}
                onSurface
                invalid={error !== undefined}
              />
              <TimeInput
                {...field}
                onSurface
                error={error !== undefined}
                autoComplete="off"
                inputProps={{
                  'aria-label': t(`openingHours.closure.${label}Time`),
                  'aria-invalid': error !== undefined,
                  'aria-describedby': describedBy || undefined,
                  inputMode: 'numeric',
                }}
              />
            </MomentRow>
            {error && <ErrorText id={`${id}-error`}>{t(error)}</ErrorText>}
            {edge === 'end' && (
              <Typography id={`${id}-hint`} variant="caption">
                {t('openingHours.closure.dayEndHint')}
              </Typography>
            )}
          </Field>
        )
      }}
    />
  )
}
