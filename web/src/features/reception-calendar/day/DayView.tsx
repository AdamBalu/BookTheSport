import { useTranslation } from 'react-i18next'
import { keepPreviousData, noop, useQueryClient } from '@tanstack/react-query'

import {
  getCalendarGetDayQueryKey,
  getCalendarGetDayQueryOptions,
  useCalendarGetDay,
  useCalendarGetDayStamp,
} from 'src/api/endpoints/reception-calendar/reception-calendar'
import { DayTitlePicker } from 'src/components/date/DayTitlePicker'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { formatLongDay } from 'src/utils/bookingFormat'
import { addDays } from 'src/utils/localTime'

import { ActivitySelect } from '../ActivitySelect'
import { CalendarDateRow } from '../CalendarDateRow'
import { CalendarLegend } from '../CalendarLegend'
import { CalendarError, ClosedDay } from '../CalendarStates'
import { GridAndPanel } from '../detail/BookingPanel.styles'
import { GridSkeleton } from '../grid/GridSkeleton'
import { STAMP_POLL, useCalendarStamp, VIEW_REFRESH } from '../live/useCalendarStamp'
import { ViewSwitch } from '../ViewSwitch'
import { DayGrid } from './DayGrid'
import { useNextOpenDay } from './useNextOpenDay'

import type { CalendarViewProps } from '../calendarView.types'

// The day view (screen-reception-calendar): the date row, the legend and the grid of the activity's courts, live
// through the day's stamp. Days are cached and the neighbours asked for ahead, so switching is instant (CAL-4).
export const DayView = ({
  activities,
  activity,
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
  const params = { activityId: activity.id, date }
  const day = useCalendarGetDay(params, { query: { ...VIEW_REFRESH, placeholderData: keepPreviousData } })
  const stamp = useCalendarGetDayStamp(params, { query: STAMP_POLL })
  const live = useCalendarStamp(stamp, day.data?.stamp, () => {
    void queryClient.invalidateQueries({ queryKey: getCalendarGetDayQueryKey(params) })
  })
  const shown = day.data
  const closed =
    shown !== undefined && (shown.span === null || (shown.state === 'closed' && shown.bookings.length === 0))
  const nextOpen = useNextOpenDay(activity.id, date, closed && !day.isPlaceholderData)
  const prefetch = (target: string) => {
    void queryClient
      .query(
        getCalendarGetDayQueryOptions(
          { activityId: activity.id, date: target },
          { query: { staleTime: VIEW_REFRESH.staleTime } },
        ),
      )
      .catch(noop)
  }
  const go = (target: string) => {
    onChange({ date: target })
    prefetch(addDays(target, -1))
    prefetch(addDays(target, 1))
  }

  const body = () => {
    if (day.isError && !shown) return <CalendarError retrying={day.isFetching} onRetry={() => void day.refetch()} />
    if (!shown) return null
    if (closed || shown.span === null)
      return <ClosedDay date={shown.date} activity={activity.name} nextOpen={nextOpen} onGo={go} />
    return (
      <DayGrid
        day={{ ...shown, span: shown.span }}
        activityName={activity.name}
        readAt={day.dataUpdatedAt}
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
        title={<DayTitlePicker title={formatLongDay(date, i18n.language)} date={date} onChange={go} />}
        labels={{
          prev: t('receptionCalendar.prevDay'),
          next: t('receptionCalendar.nextDay'),
          today: t('receptionCalendar.today'),
        }}
        atToday={date === today}
        stale={live.stale}
        onStep={(step) => {
          go(addDays(date, step))
        }}
        onPrefetch={(step) => {
          prefetch(addDays(date, step))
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
            onChange({ activity: activityId })
          }}
        />
        <ViewSwitch
          value="day"
          onChange={(view) => {
            onChange({ view })
          }}
        />
      </CalendarDateRow>
      <CalendarLegend />
      {notice}
      <GridAndPanel>
        <LoadSwap loading={day.isPending} skeleton={<GridSkeleton columns={activity.resources.length} />}>
          {body()}
        </LoadSwap>
        {panel}
      </GridAndPanel>
    </>
  )
}
