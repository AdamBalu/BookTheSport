import { type MouseEvent, type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Button } from 'src/components/Button'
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
  maxDate?: Dayjs
  note?: string
  trigger?: (props: { onClick: (event: MouseEvent<HTMLElement>) => void; expanded: boolean }) => ReactNode
}

// `maxDate` disables the days after it (the booking horizon, G5) and `note` says why under the calendar; `trigger`
// replaces the dropdown trigger (the date chips' "Jiné datum").

export const AvailabilityDatePicker = ({
  name,
  label,
  sheetTitle,
  value,
  onChange,
  availability,
  timezone,
  onMonthChange,
  maxDate,
  note,
  trigger,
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
      maxDate={maxDate}
      onMonthChange={onMonthChange}
    />
  )
  const caption = note && (
    <Typography variant="caption" component="p">
      {note}
    </Typography>
  )

  return (
    <>
      {trigger ? (
        trigger({ onClick: open, expanded: anchorEl !== null })
      ) : (
        <SurfaceTrigger
          aria-haspopup="dialog"
          aria-label={t('components.select.trigger', { label: name, value: label })}
          expanded={anchorEl !== null}
          icon={<CalendarIcon />}
          text={label}
          onClick={open}
        />
      )}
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
          <>
            {calendar}
            {caption}
          </>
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
            {caption}
          </PopoverCalendar>
        )}
      </ResponsiveSurface>
    </>
  )
}
