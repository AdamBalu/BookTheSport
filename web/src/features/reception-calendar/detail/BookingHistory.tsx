import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { HistoryIcon } from 'src/components/icons/icons'
import { formatBookingDay } from 'src/utils/bookingFormat'
import { formatLocalDate, formatMinute, wallClock } from 'src/utils/localTime'

import { Block, HistoryList, HistoryRow } from './BookingPanel.styles'

import type { BookingHistoryDto, ReceptionBookingDto } from 'src/api/model'

type Place = { resource: string; minute: number; date: string }

// A move's event names where the booking came from; where it went is the next move's "from", or where it is now.
const placesAfter = (booking: ReceptionBookingDto) => {
  const places = new Map<BookingHistoryDto, Place>()
  let next: Place = { resource: booking.resource.name, minute: booking.startMinute, date: booking.date }
  for (const entry of booking.history) {
    if (entry.kind !== 'moved') continue
    places.set(entry, next)
    next = {
      resource: entry.details.fromResourceName ?? next.resource,
      minute: entry.details.fromStartMinute ?? next.minute,
      date: entry.details.fromDate ?? next.date,
    }
  }
  return places
}

// The history (G-R25, BKG-10), newest first, what happened and who with when.
export const BookingHistory = ({ booking }: { booking: ReceptionBookingDto }) => {
  const { t, i18n } = useTranslation()
  const { timezone } = useCentre()
  const money = useMoney()
  const places = placesAfter(booking)

  const fee = (entry: BookingHistoryDto) =>
    entry.details.feeMinor
      ? t('receptionBooking.history.fee', { amount: money(entry.details.feeMinor) })
      : t('receptionBooking.history.noFee')

  const cancelled = (entry: BookingHistoryDto) => {
    if (entry.details.reason === 'closure') return t('receptionBooking.history.cancelledClosure')
    if (entry.details.reason === 'outside_hours') return t('receptionBooking.history.cancelledOutside')
    return t(
      entry.actorKind === 'customer'
        ? 'receptionBooking.history.cancelledByCustomer'
        : 'receptionBooking.history.cancelledAtDesk',
      { fee: fee(entry) },
    )
  }

  const moved = (entry: BookingHistoryDto) => {
    const to = places.get(entry)
    const fromDate = entry.details.fromDate
    const across = fromDate !== undefined && to !== undefined && fromDate !== to.date
    const place = (resource: string, minute: number, date: string) =>
      across
        ? t('receptionBooking.history.placeDay', {
            resource,
            day: formatBookingDay(date, i18n.language),
            time: formatMinute(minute),
          })
        : t('receptionBooking.history.place', { resource, time: formatMinute(minute) })
    return t('receptionBooking.history.moved', {
      from: place(entry.details.fromResourceName ?? '', entry.details.fromStartMinute ?? 0, fromDate ?? ''),
      to: place(to?.resource ?? '', to?.minute ?? 0, to?.date ?? ''),
    })
  }

  const text = (entry: BookingHistoryDto) => {
    if (entry.actorKind === 'import') return t('receptionBooking.history.imported')
    if (entry.kind === 'moved') return moved(entry)
    if (entry.kind === 'hold_released') return t('receptionBooking.history.released')
    if (entry.kind === 'limit_lifted') return t('receptionBooking.history.limitLifted')
    if (entry.kind === 'fee_waived')
      return t('receptionBooking.history.waived', { amount: money(entry.details.waivedFeeMinor ?? 0) })
    if (entry.details.reason === 'check_in_undone') return t('receptionBooking.history.checkInUndone')
    if (entry.toStatus === 'checked_in' && entry.details.method)
      return t(`receptionBooking.history.checkIn.${entry.details.method}`)
    if (entry.toStatus === 'cancelled') return cancelled(entry)
    if (entry.toStatus === 'no_show') return t('receptionBooking.history.noShow', { fee: fee(entry) })
    if (entry.kind === 'created' && entry.actorKind === 'staff')
      return t(`receptionBooking.history.createdAtDesk.${entry.toStatus ?? 'confirmed_unpaid'}`)
    if (entry.kind === 'created' && entry.toStatus === 'held') return t('receptionBooking.history.createdOnline')
    return t(`receptionBooking.history.status.${entry.toStatus ?? 'confirmed_unpaid'}`)
  }

  const actor = (entry: BookingHistoryDto) =>
    entry.details.method === 'self_service'
      ? t('receptionBooking.history.kiosk')
      : (entry.actorName ?? t(`receptionBooking.history.actor.${entry.actorKind}`))

  const when = (entry: BookingHistoryDto) => {
    const clock = wallClock(entry.at, timezone)
    return `${formatLocalDate(clock.date, i18n.language)} ${formatMinute(clock.minute)}`
  }

  if (booking.history.length === 0) return null
  return (
    <Block>
      <Typography variant="subtitle1">{t('receptionBooking.history.title')}</Typography>
      <HistoryList>
        {booking.history.map((entry) => (
          <HistoryRow key={`${entry.at}|${entry.kind}|${entry.toStatus ?? ''}`}>
            <HistoryIcon />
            <div>
              <Typography variant="body1">{text(entry)}</Typography>
              <Typography variant="caption" component="p">
                {t('receptionBooking.history.who', { actor: actor(entry), when: when(entry) })}
              </Typography>
            </div>
          </HistoryRow>
        ))}
      </HistoryList>
    </Block>
  )
}
