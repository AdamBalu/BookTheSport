import { type MouseEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@mui/material'

import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import { AppDateCalendar } from './AppDateCalendar'
import { PopoverCalendar } from './AvailabilityDatePicker.styles'
import { DateFieldFrame } from './DateFieldFrame'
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

// A calendar day (YYYY-MM-DD) in a form: a month calendar in a popover (a sheet on a phone, confirmed with "Použít").
// With the centre's zone the calendar's today follows the centre's calendar.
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
  const [pending, setPending] = useState<Dayjs>(dayjs(value))

  const close = () => {
    setAnchorEl(null)
  }
  const open = (event: MouseEvent<HTMLElement>) => {
    setPending(dayjs(value))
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
      value={sheet ? pending : dayjs(value)}
      onChange={pick}
      decorate={noDecoration}
      timezone={timezone}
      minDate={minDate === undefined ? undefined : dayjs(minDate)}
      referenceDate={dayjs(minDate ?? value)}
    />
  )

  return (
    <DateFieldFrame
      label={label}
      text={formatDate(dayjs(value), i18n.language)}
      anchorEl={anchorEl}
      onOpen={open}
      onClose={close}
      hiddenLabel={hiddenLabel}
      onSurface={onSurface}
      invalid={error !== undefined}
      error={error}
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
    </DateFieldFrame>
  )
}
