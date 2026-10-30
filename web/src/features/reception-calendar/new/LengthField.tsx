import { type Control, Controller } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { FieldFrame } from 'src/components/form/FieldFrame'
import { ClockIcon } from 'src/components/icons/icons'
import { SegmentedControl } from 'src/components/SegmentedControl'
import { AppSelect } from 'src/components/select/AppSelect'
import { formatMinute } from 'src/utils/localTime'

import { fits, type SlotLimit } from './newBooking.model'

import type { NewBookingValues } from './newBooking.schema'

// Above this many desk lengths "Délka" is a dropdown (G-R13); up to it a segmented control.
const MAX_SEGMENTS = 6

type LengthFieldProps = {
  control: Control<NewBookingValues>
  lengths: readonly number[]
  limit: SlotLimit | null
  startMinute: number | null
  // The length shown while none was picked (the form keeps null until a pick).
  fallback: number | null
}

// "Délka" of a new booking: every desk length of the activity (§2.3); one that does not fit before the next booking or
// the end of the court's bookable time is disabled, the reason in its tooltip and under the field (G-R13).
export const LengthField = ({ control, lengths, limit, startMinute, fallback }: LengthFieldProps) => {
  const { t } = useTranslation()
  const label = t('receptionBooking.new.length')
  const reason =
    limit &&
    t(limit.obstacle === 'booking' ? 'receptionBooking.new.noFitBooking' : 'receptionBooking.new.noFitClosed', {
      time: formatMinute(limit.endMinute),
    })
  const misfit = (minutes: number) => startMinute !== null && limit !== null && !fits(limit, startMinute, minutes)
  const anyMisfit = lengths.some(misfit)
  const segments = lengths.length <= MAX_SEGMENTS

  return (
    <Controller
      name="minutes"
      control={control}
      render={({ field }) => {
        const value = field.value ?? (fallback === null ? null : String(fallback))
        return (
          <FieldFrame label={label} hint={anyMisfit && reason ? reason : undefined}>
            {segments ? (
              <SegmentedControl
                label={label}
                value={value ?? ''}
                onSurface
                onChange={field.onChange}
                options={lengths.map((minutes) => ({
                  value: String(minutes),
                  label: t('receptionBooking.new.minutes', { count: minutes }),
                  disabledReason: misfit(minutes) && reason ? reason : undefined,
                }))}
              />
            ) : (
              <AppSelect
                field
                onSurface
                label={label}
                sheetTitle={label}
                icon={<ClockIcon />}
                value={value}
                onChange={field.onChange}
                options={lengths.map((minutes) => ({
                  value: String(minutes),
                  label: t('receptionBooking.new.minutes', { count: minutes }),
                  disabledReason: misfit(minutes) ? t('receptionBooking.new.noFit') : undefined,
                }))}
              />
            )}
          </FieldFrame>
        )
      }}
    />
  )
}
