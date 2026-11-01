import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Button } from 'src/components/Button'

import { AppDateCalendar } from './AppDateCalendar'
import { formatDate } from './dateFormat'
import { type DateRange, nextRange, rangeDays, rangePosition } from './dateRange'
import { Card, Field, Fields, Footer, RangeInput, Root } from './DateRangeCalendar.styles'

type DateRangeCalendarProps = {
  value: DateRange
  onChange: (range: DateRange) => void
  startLabel: string
  endLabel: string
  timezone?: string
  onApply?: () => void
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
  const days = rangeDays(value)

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
          decorate={(day) => ({ range: rangePosition(value, day) })}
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
