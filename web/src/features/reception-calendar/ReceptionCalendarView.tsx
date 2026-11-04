import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMediaQuery } from '@mui/material'

import { useCalendarGetActivities } from 'src/api/endpoints/reception-calendar/reception-calendar'
import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { usePanelRefresh } from 'src/components/booking-fees/usePanelRefresh'
import { Button } from 'src/components/Button'
import { CustomerSearchField } from 'src/components/customer-search/CustomerSearchField'
import { PlusIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { usePageSettled } from 'src/components/motion/useSettled'
import { PageStack } from 'src/components/PageStack'
import { TakePaymentDialog } from 'src/components/payment/TakePaymentDialog'
import { HiddenText } from 'src/components/visuallyHidden'

import { CalendarSkeleton } from './CalendarSkeleton'
import { CalendarError, NoActivity } from './CalendarStates'
import { DayView } from './day/DayView'
import { BookingPanel } from './detail/BookingPanel'
import { CalendarCheckInDialog } from './detail/CalendarCheckInDialog'
import { usePanelPresence } from './detail/usePanelPresence'
import { MoveConfirmDialog } from './move/MoveConfirmDialog'
import { MoveNote } from './move/MoveNote'
import { useMoveMode } from './move/useMoveMode'
import { NewBookingDialog } from './new/NewBookingDialog'
import { PickCustomerNotice } from './PickCustomerNotice'
import { HeaderRow, NewBookingBone } from './ReceptionCalendarView.styles'
import { useCalendarParams } from './useCalendarParams'
import { usePickCustomer } from './usePickCustomer'
import { WeekView } from './week/WeekView'

import type { NewBookingTarget } from './new/newBooking.model'
import type { DeskPaymentsGetDueParams } from 'src/api/model'

// screen-reception-calendar, -calendar-full, -week: the desk search and "Nová rezervace" above the day of one sport
// (or the week of one court). A block opens the booking's panel through the `booking` parameter; move mode and the
// customer preselected from a card span the day and the week, so they live here.
export const ReceptionCalendarView = () => {
  const { t } = useTranslation()
  const activities = useCalendarGetActivities()
  const list = activities.data ?? []
  const params = useCalendarParams(list)
  const settled = usePageSettled()
  const [target, setTarget] = useState<NewBookingTarget | null>(null)
  const [paying, setPaying] = useState<DeskPaymentsGetDueParams | null>(null)
  const { activity } = params
  const move = useMoveMode()
  const pick = usePickCustomer()
  const { reload } = usePanelRefresh()
  const wide = useMediaQuery(`(min-width: ${px(mockupTokens.receptionCalendar.panelWide)})`, { noSsr: true })
  // The panel of the booking someone else just changed says so (G-R23).
  const [changedId, setChangedId] = useState<string | null>(null)
  const { bookingId } = params
  const presence = usePanelPresence(bookingId)
  const moving = move.grid.moving !== null && move.grid.moving.id === bookingId
  const openNew = (next: NewBookingTarget) => {
    setTarget(pick.picked ? { ...next, customer: pick.picked } : next)
  }
  const closePanel = () => {
    move.end()
    setChangedId(null)
    params.update({ booking: null })
  }
  const onChanged = (id: string) => {
    reload(id)
    move.end()
    setChangedId(id)
  }

  const body = () => {
    if (activities.isError)
      return <CalendarError retrying={activities.isFetching} onRetry={() => void activities.refetch()} />
    if (activities.isPending) return null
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
        move={move.grid}
        notice={
          <>
            {pick.picked && (
              <PickCustomerNotice name={`${pick.picked.firstName} ${pick.picked.lastName}`} onCancel={pick.clear} />
            )}
            {moving && !wide && <MoveNote onCancel={move.end} />}
          </>
        }
        panel={
          presence.id && (
            <BookingPanel
              bookingId={presence.id}
              open={bookingId !== null}
              expanded={presence.expanded}
              slotRef={presence.slot}
              changed={changedId === presence.id}
              moving={moving}
              onClose={closePanel}
              onMove={(booking) => {
                setChangedId(null)
                move.grid.start({
                  id: booking.id,
                  version: booking.version,
                  activityId: booking.activity.id,
                  customerName: booking.customer.name,
                  resourceId: booking.resource.id,
                  resourceName: booking.resource.name,
                  date: booking.date,
                  startMinute: booking.startMinute,
                  endMinute: booking.endMinute,
                })
              }}
              onCancelMove={move.end}
              onChanged={() => {
                setChangedId(bookingId)
              }}
              onAct={() => {
                setChangedId(null)
              }}
            />
          )
        }
        onChange={params.update}
        onOpen={(id) => {
          if (move.grid.moving && move.grid.moving.id !== id) move.end()
          setChangedId(null)
          params.update({ booking: id })
        }}
        onClose={() => {
          if (move.grid.moving) move.end()
          else closePanel()
        }}
        onNew={activity.archived ? undefined : openNew}
      />
    )
  }

  return (
    <PageStack>
      <HiddenText as="h1">{t('receptionCalendar.heading')}</HiddenText>
      <HeaderRow>
        <CustomerSearchField />
        <LoadSwap
          loading={activities.isPending}
          skeleton={
            <NewBookingBone
              variant="rounded"
              width={mockupTokens.receptionCalendar.skeletonNewBooking}
              height={tokens.space.minTarget}
            />
          }
        >
          {activity && !activity.archived && (
            <Button
              size="small"
              startIcon={<PlusIcon />}
              onClick={() => {
                // A past day takes no new booking (G-R6): the dialog starts on today, where the grid has its "+".
                openNew({ activityId: activity.id, date: params.date < params.today ? params.today : params.date })
              }}
            >
              {t('receptionCalendar.newBooking')}
            </Button>
          )}
        </LoadSwap>
      </HeaderRow>
      <LoadSwap
        loading={activities.isPending}
        skeleton={
          <CalendarSkeleton
            view={params.view === 'week' ? 'week' : 'day'}
            onView={(view) => {
              params.update({ view })
            }}
          />
        }
      >
        {body()}
      </LoadSwap>
      <NewBookingDialog
        target={target}
        onClose={() => {
          setTarget(null)
        }}
        onCreated={(booking, payment) => {
          if (pick.picked) pick.clear()
          if (payment === 'at_desk' && booking.payment.outstandingMinor > 0) setPaying({ orderId: booking.orderId })
        }}
      />
      <TakePaymentDialog
        query={paying}
        onClose={() => {
          setPaying(null)
        }}
      />
      <MoveConfirmDialog
        moving={move.grid.moving}
        target={move.grid.target}
        preview={move.preview}
        onBack={move.back}
        onDone={move.end}
        onTaken={move.taken}
        onChanged={onChanged}
        onRepreview={move.repreview}
      />
      <CalendarCheckInDialog />
    </PageStack>
  )
}
