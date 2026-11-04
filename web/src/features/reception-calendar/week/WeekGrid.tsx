import { useTranslation } from 'react-i18next'

import { formatBookingDay, formatChipDay } from 'src/utils/bookingFormat'

import { CalendarGrid } from '../grid/CalendarGrid'
import { layoutColumn, nowPosition, weekRows } from '../grid/gridLayout'
import { useFlagText } from '../hover/useFlagText'
import { useArrivals } from '../live/useArrivals'
import { useCentreNow } from '../live/useCentreNow'

import type { GridMove } from '../move/moveMode.types'
import type { NewBookingTarget } from '../new/newBooking.model'
import type { ReceptionWeekDto } from 'src/api/model'

type WeekGridProps = {
  week: ReceptionWeekDto & { span: NonNullable<ReceptionWeekDto['span']> }
  readAt: number
  openId: string | null
  panelMounted: boolean
  settled: boolean
  move: GridMove
  onOpen: (bookingId: string) => void
  onClose: () => void
  onNew?: (target: NewBookingTarget) => void
}

// screen-reception-week (CAL-5): one court's seven days as columns, today tinted with the now line, a closed day one
// striped block (G-R10); every slot's "+" spans the activity's slot on the half-hour rows.
export const WeekGrid = ({
  week,
  readAt,
  openId,
  panelMounted,
  settled,
  move,
  onOpen,
  onClose,
  onNew,
}: WeekGridProps) => {
  const { t, i18n } = useTranslation()
  const flagOf = useFlagText()
  const now = useCentreNow(week.serverNow, readAt)
  const arrived = useArrivals(
    `${week.activityId}|${week.resource.id}|${week.weekStart}`,
    week.bookings.map((booking) => booking.id),
  )
  const rows = weekRows(week.span)
  const columns = week.days.map((day) =>
    layoutColumn(
      {
        key: day.date,
        resourceId: week.resource.id,
        resourceName: week.resource.name,
        activityId: week.activityId,
        date: day.date,
        state: day.state,
        open: day.open,
        closures: day.closures,
        bookable: day.bookable,
        grid: day.grid,
        bookings: week.bookings.filter((booking) => booking.date === day.date),
      },
      rows,
      week.slotMinutes,
      { pastDay: now !== null && day.date < now.date, minute: now?.date === day.date ? now.minute : null },
      move.moving,
    ),
  )
  const todayColumn = week.days.findIndex((day) => day.date === now?.date)
  const position = todayColumn >= 0 && now ? nowPosition(rows, now.minute) : null
  return (
    <CalendarGrid
      label={t('receptionCalendar.weekGrid', { resource: week.resource.name })}
      headers={week.days.map((day) => ({
        key: day.date,
        label: t('receptionCalendar.weekDay', formatChipDay(day.date, i18n.language)),
        today: day.date === now?.date,
      }))}
      rows={rows}
      columns={columns}
      places={week.days.map((day) => formatBookingDay(day.date, i18n.language))}
      now={position && { ...position, from: todayColumn, to: todayColumn + 1 }}
      arrived={arrived}
      settled={settled}
      openId={openId}
      closedNotes
      panelMounted={panelMounted}
      slotMinutes={week.slotMinutes}
      move={move}
      flagOf={(column, booking) => flagOf(column.source, booking)}
      onSlot={
        onNew &&
        ((column, slot) => {
          onNew({
            activityId: week.activityId,
            date: column.source.date,
            resourceId: week.resource.id,
            startsAt: slot.startsAt,
          })
        })
      }
      onOpen={onOpen}
      onEscape={onClose}
    />
  )
}
