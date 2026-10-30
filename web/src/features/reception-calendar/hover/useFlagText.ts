import { useTranslation } from 'react-i18next'

import { formatWindow } from 'src/utils/bookingFormat'

import type { ColumnSource } from '../grid/gridLayout'
import type { CalendarBookingDto } from 'src/api/model'

// The hover card's line for a flagged booking (G-R4): the closure over it with its reason, or the court's hours that
// day it lies outside of; the grid knows both from the day, so the card needs no other read.
export const useFlagText = () => {
  const { t } = useTranslation()
  return (source: ColumnSource, booking: CalendarBookingDto) => {
    if (booking.attention === 'closure') {
      const closure = source.closures.find(
        (entry) => entry.startMinute < booking.endMinute && booking.startMinute < entry.endMinute,
      )
      return closure ? t('receptionCalendar.hover.closure', { reason: closure.reason }) : null
    }
    if (booking.attention !== 'outside_hours') return null
    if (source.open.length === 0) return t('receptionCalendar.hover.outsideClosed')
    return t('receptionCalendar.hover.outsideHours', {
      hours: source.open.map((range) => formatWindow(range.startMinute, range.endMinute)).join(', '),
    })
  }
}
