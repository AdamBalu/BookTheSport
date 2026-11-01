import { type MouseEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Button } from 'src/components/Button'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import { AppDateCalendar } from './AppDateCalendar'
import { PopoverCalendar } from './AvailabilityDatePicker.styles'
import { DateFieldFrame } from './DateFieldFrame'
import { formatDate, isoDate } from './dateFormat'
import { type DateRange, nextRange, rangeDays, type RangeEdge, rangePosition } from './dateRange'
import { Footer } from './DateRangeCalendar.styles'
import { dayjs } from './dayjs'

type DateRangePickerFieldProps = {
  label: string
  title: string
  edge: RangeEdge
  start: string
  end: string
  onApply: (start: string, end: string) => void
  minDate?: string
  timezone?: string
  hiddenLabel?: boolean
  onSurface?: boolean
  invalid?: boolean
}

// One end of a date range (YYYY-MM-DD) in a form, showing that end's day; it opens the admin range picker
// (screen-component-date-picker): the first click sets the start, the second the end, "Použít" takes both.
export const DateRangePickerField = ({
  label,
  title,
  edge,
  start,
  end,
  onApply,
  minDate,
  timezone,
  hiddenLabel = false,
  onSurface = false,
  invalid = false,
}: DateRangePickerFieldProps) => {
  const { t, i18n } = useTranslation()
  const sheet = useSheetLayout()
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const [pending, setPending] = useState<DateRange>([dayjs(start), dayjs(end)])
  const [from, to] = pending
  const days = rangeDays(pending)

  const close = () => {
    setAnchorEl(null)
  }
  const open = (event: MouseEvent<HTMLElement>) => {
    setPending([dayjs(start), dayjs(end)])
    setAnchorEl(event.currentTarget)
  }
  const apply = () => {
    if (from && to) onApply(isoDate(from), isoDate(to))
    close()
  }
  const applyLabel = t('components.date.apply')
  const count = (
    <Typography variant="caption" aria-live="polite">
      {days !== null && t('components.date.days', { count: days })}
    </Typography>
  )

  const calendar = (
    <AppDateCalendar
      value={to ?? from}
      onChange={(day) => {
        setPending(nextRange(pending, day, edge))
      }}
      decorate={(day) => ({ range: rangePosition(pending, day) })}
      timezone={timezone}
      minDate={minDate === undefined ? undefined : dayjs(minDate)}
      referenceDate={from ?? undefined}
    />
  )

  return (
    <DateFieldFrame
      label={label}
      title={title}
      text={formatDate(dayjs(edge === 'start' ? start : end), i18n.language)}
      anchorEl={anchorEl}
      onOpen={open}
      onClose={close}
      hiddenLabel={hiddenLabel}
      onSurface={onSurface}
      invalid={invalid}
      footer={
        sheet && (
          <Button fullWidth disabled={days === null} onClick={apply}>
            {applyLabel}
          </Button>
        )
      }
    >
      {sheet ? (
        <>
          {calendar}
          {count}
        </>
      ) : (
        <PopoverCalendar>
          {calendar}
          <Footer>
            {count}
            <Button size="small" disabled={days === null} onClick={apply}>
              {applyLabel}
            </Button>
          </Footer>
        </PopoverCalendar>
      )}
    </DateFieldFrame>
  )
}
