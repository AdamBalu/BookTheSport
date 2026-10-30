import { type MouseEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@mui/material'

import { ErrorText, Field, Label } from 'src/components/form/FormTextField.styles'
import { CalendarIcon } from 'src/components/icons/icons'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { SurfaceTrigger } from 'src/components/surface/SurfaceTrigger'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import { AppDateCalendar } from './AppDateCalendar'
import { PopoverCalendar } from './AvailabilityDatePicker.styles'
import { formatDate, isoDate } from './dateFormat'
import { type Dayjs, dayjs } from './dayjs'

type DatePickerFieldProps = {
  label: string
  value: string
  onChange: (date: string) => void
  minDate?: string
  timezone?: string
  hiddenLabel?: boolean
  onSurface?: boolean
  error?: string
}

const noDecoration = () => ({})

// A calendar day (YYYY-MM-DD) in a form (mockup .field with .ad-sel and the calendar icon): the label above, the
// day as text, a month calendar in a popover (a sheet on a phone, confirmed with "Použít").
export const DatePickerField = ({
  label,
  value,
  onChange,
  minDate,
  timezone,
  hiddenLabel = false,
  onSurface = false,
  error,
}: DatePickerFieldProps) => {
  const { t, i18n } = useTranslation()
  const sheet = useSheetLayout()
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  // With the centre's zone the calendar's today, its first month and the earliest day follow the centre's calendar.
  const day = (date: string) => (timezone ? dayjs.tz(date, timezone) : dayjs(date))
  const [pending, setPending] = useState<Dayjs>(day(value))
  const text = formatDate(dayjs(value), i18n.language)

  const close = () => {
    setAnchorEl(null)
  }
  const open = (event: MouseEvent<HTMLElement>) => {
    setPending(day(value))
    setAnchorEl(event.currentTarget)
  }
  const pick = (day: Dayjs) => {
    if (sheet) {
      setPending(day)
      return
    }
    onChange(isoDate(day))
    close()
  }

  const calendar = (
    <AppDateCalendar
      value={sheet ? pending : day(value)}
      onChange={pick}
      decorate={noDecoration}
      timezone={timezone}
      minDate={minDate === undefined ? undefined : day(minDate)}
      referenceDate={day(minDate ?? value)}
    />
  )

  return (
    <Field>
      <Label as="span" srOnly={hiddenLabel}>
        {label}
      </Label>
      <SurfaceTrigger
        aria-haspopup="dialog"
        aria-label={t('components.select.trigger', { label, value: text })}
        aria-invalid={error !== undefined}
        expanded={anchorEl !== null}
        field
        onSurface={onSurface}
        endIcon={<CalendarIcon />}
        text={text}
        onClick={open}
      />
      {error && <ErrorText>{error}</ErrorText>}
      <ResponsiveSurface
        open={anchorEl !== null}
        anchorEl={anchorEl}
        onClose={close}
        title={label}
        footer={
          sheet && (
            <Button
              fullWidth
              onClick={() => {
                onChange(isoDate(pending))
                close()
              }}
            >
              {t('components.date.apply')}
            </Button>
          )
        }
      >
        {sheet ? calendar : <PopoverCalendar>{calendar}</PopoverCalendar>}
      </ResponsiveSurface>
    </Field>
  )
}
