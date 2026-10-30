import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { ChevronDownIcon, ClockIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'

import { InfoCaption, InfoSection } from './PublicHomeDetails.styles'
import {
  formatExceptionDates,
  formatMinuteRanges,
  formatTodayRanges,
  isOpenAt,
  isoWeekday,
  weekdayName,
} from './publicHours.format'
import {
  ExceptionsTitle,
  Expand,
  HourRow,
  Hours,
  TodayBadge,
  TodayLabel,
  TodayRow,
  WeekToggle,
} from './PublicOpeningHours.styles'
import { useHoursClock } from './useHoursClock'

import type { PublicOpeningHoursDto } from 'src/api/model'

// The info card's hours: today first with an open / closed badge (D7), "Celý týden" opens the week and exceptions.
export const PublicOpeningHours = ({ hours }: { hours: PublicOpeningHoursDto }) => {
  const { t, i18n } = useTranslation()
  const centre = useCentre()
  const [expanded, setExpanded] = useState(false)
  const expandId = useId()
  const { today, week, exceptions } = hours
  const now = useHoursClock(today.date, centre.timezone)
  const open = isOpenAt(today.ranges, now)
  const todayWeekday = isoWeekday(today.date)
  const closed = t('publicHome.hours.closed')
  return (
    <InfoSection aria-label={t('publicHome.hours.title')}>
      <InfoCaption>{t('publicHome.hours.title')}</InfoCaption>
      <TodayRow>
        <TodayLabel>
          <ClockIcon />
          <Typography variant="subtitle1">
            {today.ranges.length > 0
              ? t('publicHome.hours.today', { hours: formatTodayRanges(today.ranges, centre.timezone, today.date, t) })
              : t('publicHome.hours.todayClosed')}
          </Typography>
        </TodayLabel>
        <StatusBadge tone={open ? 'done' : 'danger'}>{open ? t('publicHome.hours.open') : closed}</StatusBadge>
      </TodayRow>
      <WeekToggle
        aria-expanded={expanded}
        aria-controls={expandId}
        onClick={() => {
          setExpanded(!expanded)
        }}
      >
        <span>{expanded ? t('publicHome.hours.hideWeek') : t('publicHome.hours.week')}</span>
        <ChevronDownIcon />
      </WeekToggle>
      <Expand id={expandId} hidden={!expanded}>
        <Hours>
          {week.map(({ weekday, ranges }, step) => (
            <HourRow key={weekday} step={step} today={weekday === todayWeekday}>
              <dt>
                {weekdayName(weekday, i18n.language)}
                {weekday === todayWeekday && (
                  <>
                    {' '}
                    <TodayBadge tone="accent">{t('publicHome.hours.todayBadge')}</TodayBadge>
                  </>
                )}
              </dt>
              <dd>{ranges.length > 0 ? formatMinuteRanges(ranges, t) : closed}</dd>
            </HourRow>
          ))}
        </Hours>
        {exceptions.length > 0 && (
          <>
            <ExceptionsTitle step={week.length}>{t('publicHome.hours.exceptions')}</ExceptionsTitle>
            <Hours>
              {exceptions.map((exception, index) => (
                <HourRow key={`${exception.dateFrom}:${exception.dateTo}`} step={week.length + 1 + index}>
                  <dt>
                    {t('publicHome.hours.exception', {
                      dates: formatExceptionDates(exception, i18n.language, t),
                      reason: exception.reason,
                    })}
                  </dt>
                  <dd>{exception.range ? formatMinuteRanges([exception.range], t) : closed}</dd>
                </HourRow>
              ))}
            </Hours>
          </>
        )}
      </Expand>
    </InfoSection>
  )
}
