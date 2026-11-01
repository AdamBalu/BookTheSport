import { type MouseEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from 'src/components/Button'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { DAY_MONTH_YEAR } from 'src/utils/localTime'

import { AppDateCalendar } from './AppDateCalendar'
import { PopoverCalendar } from './AvailabilityDatePicker.styles'
import { DateFieldFrame } from './DateFieldFrame'
import { formatDate, formatDayMonth, isoDate } from './dateFormat'
import { type Dayjs, dayjs } from './dayjs'

type DatePickerFieldProps = {
  label: string
  value: string
  onChange: (date: string) => void
  minDate?: string
  maxDate?: string
  timezone?: string
  hiddenLabel?: boolean
  onSurface?: boolean
  error?: string
  clear?: { label: string; emptyText: string; onClear: () => void }
  yearless?: boolean
}

const noDecoration = () => ({})
const thisMonth = () => dayjs().year(DAY_MONTH_YEAR).startOf('month')

// A calendar day (YYYY-MM-DD) in a form: a month calendar in a popover (a sheet on a phone, confirmed with "Použít").
// With the centre's zone the calendar's today follows the centre's calendar; an empty value asks for a day. `clear`
// makes the empty day a value (an open end): the field then reads `emptyText`, and a text button under the calendar
// empties it. `yearless` picks a day and month: the value is that day of DAY_MONTH_YEAR, shown as "30. 6.".
export const DatePickerField = ({
  label,
  value,
  onChange,
  minDate,
  maxDate,
  timezone,
  hiddenLabel = false,
  onSurface = false,
  error,
  clear,
  yearless = false,
}: DatePickerFieldProps) => {
  const { t, i18n } = useTranslation()
  const sheet = useSheetLayout()
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const selected = value === '' ? null : dayjs(value)
  const [pending, setPending] = useState<Dayjs | null>(selected)

  const close = () => {
    setAnchorEl(null)
  }
  const open = (event: MouseEvent<HTMLElement>) => {
    setPending(selected)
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
      value={sheet ? pending : selected}
      onChange={pick}
      decorate={noDecoration}
      timezone={timezone}
      minDate={minDate === undefined ? undefined : dayjs(minDate)}
      maxDate={maxDate === undefined ? undefined : dayjs(maxDate)}
      referenceDate={minDate === undefined ? (selected ?? (yearless ? thisMonth() : undefined)) : dayjs(minDate)}
      yearless={yearless}
    />
  )

  return (
    <DateFieldFrame
      label={label}
      text={
        selected
          ? (yearless ? formatDayMonth : formatDate)(selected, i18n.language)
          : (clear?.emptyText ?? t(yearless ? 'components.date.chooseDayMonth' : 'components.date.choose'))
      }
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
            disabled={pending === null}
            onClick={() => {
              if (pending) onChange(isoDate(pending))
              close()
            }}
          >
            {t('components.date.apply')}
          </Button>
        )
      }
    >
      {sheet ? calendar : <PopoverCalendar>{calendar}</PopoverCalendar>}
      {clear && (
        <Button
          variant="text"
          size="small"
          onClick={() => {
            clear.onClear()
            close()
          }}
        >
          {clear.label}
        </Button>
      )}
    </DateFieldFrame>
  )
}
