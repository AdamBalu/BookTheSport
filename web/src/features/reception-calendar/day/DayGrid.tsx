import { useTranslation } from 'react-i18next'

import { OptionAttributes } from 'src/components/select/OptionAttributes'
import { useCourtAttributes } from 'src/components/select/useCourtAttributes'

import { CalendarGrid } from '../grid/CalendarGrid'
import { dayRows, layoutColumn, nowPosition } from '../grid/gridLayout'
import { useFlagText } from '../hover/useFlagText'
import { useArrivals } from '../live/useArrivals'
import { useCentreNow } from '../live/useCentreNow'

import type { GridMove } from '../move/moveMode.types'
import type { NewBookingTarget } from '../new/newBooking.model'
import type { ReceptionDayDto } from 'src/api/model'

type DayGridProps = {
  day: ReceptionDayDto & { span: NonNullable<ReceptionDayDto['span']> }
  activityName: string
  readAt: number
  openId: string | null
  panelMounted: boolean
  settled: boolean
  move: GridMove
  onOpen: (bookingId: string) => void
  onClose: () => void
  onNew?: (target: NewBookingTarget) => void
}

// screen-reception-calendar: the day of one activity, its courts as columns over the opening day (CAL-1, BKG-17), the
// courts' attribute icons in the header (RES-8, G-R5).
export const DayGrid = ({
  day,
  activityName,
  readAt,
  openId,
  panelMounted,
  settled,
  move,
  onOpen,
  onClose,
  onNew,
}: DayGridProps) => {
  const { t } = useTranslation()
  const attributesOf = useCourtAttributes()
  const flagOf = useFlagText()
  const now = useCentreNow(day.serverNow, readAt)
  const arrived = useArrivals(
    `${day.activityId}|${day.date}`,
    day.bookings.map((booking) => booking.id),
  )
  const rows = dayRows(day.span, day.grid, day.slotMinutes)
  const today = now?.date === day.date
  const columnNow = {
    pastDay: now !== null && day.date < now.date,
    minute: today ? now.minute : null,
  }
  const columns = day.resources.map((resource) =>
    layoutColumn(
      {
        key: resource.id,
        resourceId: resource.id,
        resourceName: resource.name,
        activityId: day.activityId,
        date: day.date,
        state: day.state,
        open: resource.open,
        closures: resource.closures,
        bookable: resource.bookable,
        grid: day.grid,
        bookings: day.bookings.filter((booking) => booking.resourceId === resource.id),
      },
      rows,
      day.slotMinutes,
      columnNow,
      move.moving,
    ),
  )
  const position = today ? nowPosition(rows, now.minute) : null
  return (
    <CalendarGrid
      label={t('receptionCalendar.dayGrid', { activity: activityName })}
      headers={day.resources.map((resource) => ({
        key: resource.id,
        label: resource.name,
        adornment: <OptionAttributes items={attributesOf(resource)} />,
      }))}
      rows={rows}
      columns={columns}
      places={day.resources.map((resource) => resource.name)}
      now={position && { ...position, from: 0, to: columns.length }}
      arrived={arrived}
      settled={settled}
      openId={openId}
      panelMounted={panelMounted}
      slotMinutes={day.slotMinutes}
      move={move}
      flagOf={(column, booking) => flagOf(column.source, booking)}
      onSlot={
        onNew &&
        ((column, slot) => {
          onNew({
            activityId: day.activityId,
            date: day.date,
            resourceId: column.source.resourceId,
            startsAt: slot.startsAt,
          })
        })
      }
      onOpen={onOpen}
      onEscape={onClose}
    />
  )
}
