import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'

import { AppDateCalendar } from './AppDateCalendar'
import { formatDate } from './dateFormat'
import { Card, Field, Fields, Footer, RangeInput, Root } from './DateRangeCalendar.styles'

import type { RangePosition } from './dayDecoration'
import type { Dayjs } from './dayjs'

export type DateRange = readonly [Dayjs | null, Dayjs | null]

type DateRangeCalendarProps = {
  value: DateRange
  onChange: (range: DateRange) => void
  startLabel: string
  endLabel: string
  timezone?: string
  onApply?: () => void
}

const nextRange = ([start, end]: DateRange, day: Dayjs): DateRange => {
  if (!start || end || day.isBefore(start, 'day')) return [day, null]
  return [start, day]
}

const position = ([start, end]: DateRange, day: Dayjs): RangePosition | undefined => {
  if (!start) return undefined
  if (!end || start.isSame(end, 'day')) return day.isSame(start, 'day') ? 'single' : undefined
  if (day.isSame(start, 'day')) return 'start'
  if (day.isSame(end, 'day')) return 'end'
  return day.isAfter(start, 'day') && day.isBefore(end, 'day') ? 'middle' : undefined
}

export const DateRangeCalendar = ({
  value,
  onChange,
  startLabel,
  endLabel,
  timezone,
  onApply,
}: DateRangeCalendarProps) => {
  const { t, i18n } = useTranslation()
  const startId = useId()
  const endId = useId()
  const [start, end] = value
  const pickingEnd = start !== null && end === null
  const days = start && end ? end.diff(start, 'day') + 1 : null

  return (
    <Root>
      <Fields>
        <Field>
          <label htmlFor={startId}>{startLabel}</label>
          <RangeInput
            id={startId}
            readOnly
            value={start ? formatDate(start, i18n.language) : ''}
            data-active={!pickingEnd}
          />
        </Field>
        <Field>
          <label htmlFor={endId}>{endLabel}</label>
          <RangeInput id={endId} readOnly value={end ? formatDate(end, i18n.language) : ''} data-active={pickingEnd} />
        </Field>
      </Fields>
      <Card>
        <AppDateCalendar
          value={end ?? start}
          referenceDate={start ?? undefined}
          timezone={timezone}
          onChange={(day) => {
            onChange(nextRange(value, day))
          }}
          decorate={(day) => ({ range: position(value, day) })}
        />
        {onApply && (
          <Footer>
            <Typography variant="caption" aria-live="polite">
              {days !== null && t('components.date.days', { count: days })}
            </Typography>
            <Button size="small" disabled={days === null} onClick={onApply}>
              {t('components.date.apply')}
            </Button>
          </Footer>
        )}
      </Card>
    </Root>
  )
}
