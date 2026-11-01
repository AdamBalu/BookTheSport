import { useTranslation } from 'react-i18next'
import { keepPreviousData, noop, useQueryClient } from '@tanstack/react-query'

import {
  getCalendarGetWeekQueryKey,
  getCalendarGetWeekQueryOptions,
  useCalendarGetWeek,
  useCalendarGetWeekStamp,
} from 'src/api/endpoints/reception-calendar/reception-calendar'
import { DayTitlePicker } from 'src/components/date/DayTitlePicker'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { formatChipDay, weekdayIndex } from 'src/utils/bookingFormat'
import { addDays, formatLocalDate } from 'src/utils/localTime'

import { ActivitySelect } from '../ActivitySelect'
import { CalendarDateRow } from '../CalendarDateRow'
import { CalendarLegend } from '../CalendarLegend'
import { CalendarError } from '../CalendarStates'
import { GridAndPanel } from '../detail/BookingPanel.styles'
import { GridSkeleton } from '../grid/GridSkeleton'
import { STAMP_POLL, useCalendarStamp, VIEW_REFRESH } from '../live/useCalendarStamp'
import { ViewSwitch } from '../ViewSwitch'
import { ResourceSelect } from './ResourceSelect'
import { WeekGrid } from './WeekGrid'

import type { CalendarViewProps } from '../calendarView.types'

const DAYS_PER_WEEK = 7

const mondayOf = (date: string) => addDays(date, -weekdayIndex(date))

// The week view (screen-reception-week, CAL-5): one court of the activity over the week from Monday, live through the
// week's stamp; the arrows move by a week.
export const WeekView = ({
  activities,
  activity,
  resource,
  date,
  today,
  openId,
  settled,
  move,
  panel,
  notice,
  onChange,
  onOpen,
  onClose,
  onNew,
}: CalendarViewProps) => {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const monday = mondayOf(date)
  const days = Array.from({ length: DAYS_PER_WEEK }, (_, index) => addDays(monday, index))
  const resourceId = resource?.id ?? ''
  const params = { activityId: activity.id, resourceId, date: monday }
  const enabled = resource !== null
  const week = useCalendarGetWeek(params, { query: { ...VIEW_REFRESH, enabled, placeholderData: keepPreviousData } })
  const stamp = useCalendarGetWeekStamp(params, { query: { ...STAMP_POLL, enabled } })
  const live = useCalendarStamp(stamp, week.data?.stamp, () => {
    void queryClient.invalidateQueries({ queryKey: getCalendarGetWeekQueryKey(params) })
  })
  const prefetch = (target: string) => {
    void queryClient
      .query(
        getCalendarGetWeekQueryOptions(
          { activityId: activity.id, resourceId, date: target },
          { query: { staleTime: VIEW_REFRESH.staleTime } },
        ),
      )
      .catch(noop)
  }
  const go = (target: string) => {
    onChange({ date: target })
    prefetch(mondayOf(addDays(target, -DAYS_PER_WEEK)))
    prefetch(mondayOf(addDays(target, DAYS_PER_WEEK)))
  }
  const shown = week.data
  const title = t('receptionCalendar.weekTitle', {
    from: formatLocalDate(monday, i18n.language),
    to: formatLocalDate(addDays(monday, DAYS_PER_WEEK - 1), i18n.language, true),
  })

  const body = () => {
    if (week.isError && !shown) return <CalendarError retrying={week.isFetching} onRetry={() => void week.refetch()} />
    if (!shown?.span) return null
    return (
      <WeekGrid
        week={{ ...shown, span: shown.span }}
        readAt={week.dataUpdatedAt}
        openId={openId}
        panelMounted={Boolean(panel)}
        settled={settled}
        move={move}
        onOpen={onOpen}
        onClose={onClose}
        onNew={onNew}
      />
    )
  }

  return (
    <>
      <CalendarDateRow
        title={<DayTitlePicker week title={title} date={date} onChange={go} />}
        labels={{
          prev: t('receptionCalendar.prevWeek'),
          next: t('receptionCalendar.nextWeek'),
          today: t('receptionCalendar.thisWeek'),
        }}
        atToday={monday === mondayOf(today)}
        stale={live.stale}
        onStep={(step) => {
          go(addDays(monday, step * DAYS_PER_WEEK))
        }}
        onPrefetch={(step) => {
          prefetch(addDays(monday, step * DAYS_PER_WEEK))
        }}
        onToday={() => {
          go(today)
        }}
        refreshing={live.refreshing}
        onRefresh={live.refresh}
      >
        <ActivitySelect
          activities={activities}
          value={activity.id}
          onChange={(activityId) => {
            onChange({ activity: activityId, resource: null })
          }}
        />
        {resource && (
          <ResourceSelect
            courts={activity.resources}
            value={resource.id}
            onChange={(id) => {
              onChange({ resource: id })
            }}
          />
        )}
        <ViewSwitch
          value="week"
          onChange={(view) => {
            onChange({ view })
          }}
        />
      </CalendarDateRow>
      <CalendarLegend />
      {notice}
      <GridAndPanel>
        <LoadSwap
          loading={week.isPending}
          skeleton={
            <GridSkeleton
              columns={DAYS_PER_WEEK}
              headers={days.map((day) => t('receptionCalendar.weekDay', formatChipDay(day, i18n.language)))}
            />
          }
        >
          {body()}
        </LoadSwap>
        {panel}
      </GridAndPanel>
    </>
  )
}
