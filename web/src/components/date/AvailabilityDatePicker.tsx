import { type MouseEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@mui/material'

import { CalendarIcon } from 'src/components/icons/icons'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { SurfaceTrigger } from 'src/components/surface/SurfaceTrigger'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import { AppDateCalendar } from './AppDateCalendar'
import { Legend, PopoverCalendar } from './AvailabilityDatePicker.styles'
import { formatDayWithWeekday, isoDate } from './dateFormat'

import type { Availability } from './dayDecoration'
import type { Dayjs } from './dayjs'

type AvailabilityDatePickerProps = {
  name: string
  label: string
  sheetTitle: string
  value: Dayjs | null
  onChange: (day: Dayjs) => void
  availability: Readonly<Partial<Record<string, Availability>>>
  timezone: string
  onMonthChange?: (month: Dayjs) => void
}

export const AvailabilityDatePicker = ({
  name,
  label,
  sheetTitle,
  value,
  onChange,
  availability,
  timezone,
  onMonthChange,
}: AvailabilityDatePickerProps) => {
  const { t, i18n } = useTranslation()
  const sheet = useSheetLayout()
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const [pending, setPending] = useState<Dayjs | null>(value)

  const close = () => {
    setAnchorEl(null)
  }
  const open = (event: MouseEvent<HTMLElement>) => {
    setPending(value)
    setAnchorEl(event.currentTarget)
  }
  const pick = (day: Dayjs) => {
    if (sheet) {
      setPending(day)
      return
    }
    onChange(day)
    close()
  }
  const confirm = () => {
    if (pending) onChange(pending)
    close()
  }

  const calendar = (
    <AppDateCalendar
      value={sheet ? pending : value}
      onChange={pick}
      decorate={(day) => ({ availability: availability[isoDate(day)] })}
      timezone={timezone}
      disablePast
      onMonthChange={onMonthChange}
    />
  )

  return (
    <>
      <SurfaceTrigger
        aria-haspopup="dialog"
        aria-label={t('components.select.trigger', { label: name, value: label })}
        expanded={anchorEl !== null}
        icon={<CalendarIcon />}
        text={label}
        onClick={open}
      />
      <ResponsiveSurface
        open={anchorEl !== null}
        anchorEl={anchorEl}
        onClose={close}
        title={sheet ? sheetTitle : label}
        footer={
          pending && (
            <Button fullWidth onClick={confirm}>
              {t('components.date.show', { date: formatDayWithWeekday(pending, i18n.language) })}
            </Button>
          )
        }
      >
        {sheet ? (
          calendar
        ) : (
          <PopoverCalendar>
            {calendar}
            <Legend>
              <span>
                <i className="free" />
                {t('components.date.free')}
              </span>
              <span>
                <i className="soldOut" />
                {t('components.date.soldOut')}
              </span>
            </Legend>
          </PopoverCalendar>
        )}
      </ResponsiveSurface>
    </>
  )
}
