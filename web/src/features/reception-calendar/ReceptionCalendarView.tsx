import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@mui/material'

import { useCalendarGetActivities } from 'src/api/endpoints/reception-calendar/reception-calendar'
import { mockupTokens } from 'src/app/tokens'
import { CustomerSearchField } from 'src/components/customer-search/CustomerSearchField'
import { PlusIcon } from 'src/components/icons/icons'
import { useSettled } from 'src/components/motion/useSettled'
import { PageStack } from 'src/components/PageStack'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'
import { HiddenText } from 'src/components/visuallyHidden'

import { CalendarError, NoActivity } from './CalendarStates'
import { DayView } from './day/DayView'
import { GridSkeleton } from './grid/GridSkeleton'
import { NewBookingDialog } from './new/NewBookingDialog'
import { HeaderRow } from './ReceptionCalendarView.styles'
import { useCalendarParams } from './useCalendarParams'
import { WeekView } from './week/WeekView'

import type { NewBookingTarget } from './new/newBooking.model'

// screen-reception-calendar, -calendar-full, -week: the desk search and "Nová rezervace" above the day of one sport
// (or the week of one court). A block opens the booking's panel through the `booking` parameter (T10 draws it).
export const ReceptionCalendarView = () => {
  const { t } = useTranslation()
  const activities = useCalendarGetActivities()
  const list = activities.data ?? []
  const params = useCalendarParams(list)
  const settled = useSettled()
  const { showLoader } = useLoaderVisibility(activities.isPending)
  const [target, setTarget] = useState<NewBookingTarget | null>(null)
  const { activity } = params

  const body = () => {
    if (activities.isError) return <CalendarError onRetry={() => void activities.refetch()} />
    if (activities.isPending)
      return showLoader ? <GridSkeleton columns={mockupTokens.receptionCalendar.skeletonColumns} /> : null
    if (!activity) return <NoActivity />
    const View = params.view === 'week' ? WeekView : DayView
    return (
      <View
        activities={list}
        activity={activity}
        resource={params.resource}
        date={params.date}
        today={params.today}
        openId={params.bookingId}
        settled={settled}
        onChange={params.update}
        onOpen={(bookingId) => {
          params.update({ booking: bookingId })
        }}
        onClose={() => {
          params.update({ booking: null })
        }}
        onNew={setTarget}
      />
    )
  }

  return (
    <PageStack>
      <HiddenText as="h1">{t('receptionCalendar.heading')}</HiddenText>
      <HeaderRow>
        <CustomerSearchField />
        {activity && (
          <Button
            size="small"
            startIcon={<PlusIcon />}
            onClick={() => {
              setTarget({ activityId: activity.id, date: params.date })
            }}
          >
            {t('receptionCalendar.newBooking')}
          </Button>
        )}
      </HeaderRow>
      {body()}
      <NewBookingDialog
        target={target}
        onClose={() => {
          setTarget(null)
        }}
      />
    </PageStack>
  )
}
