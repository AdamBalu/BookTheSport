import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { CourtIcon } from 'src/components/icons/icons'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import {
  BookingRow,
  CourtRow,
  CourtRows,
  Figure,
  Grow,
  OrderCard,
  OrderHeader,
} from 'src/components/payment/Checkout.styles'
import { formatBookingDay, formatBookingWhen } from 'src/utils/bookingFormat'
import { formatMinute } from 'src/utils/localTime'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { courtSummary } from './checkout.format'

import type { BookingLineDto, HeldOrderDto } from 'src/api/model'

type BookingSummaryCardProps = { order: HeldOrderDto; lines: BookingLineDto[] | null; off?: boolean }

// The held order with each court's own price (court time and surcharges). One court as drawn: "Squash · Kurt 2",
// "Čt 30. 10. · 18:00–19:00 · 60 min" and its price; more courts (G38): "Squash · 2 kurty" and a row per court. No lines:
// no figures.
export const BookingSummaryCard = ({ order, lines, off = false }: BookingSummaryCardProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const price = (resourceId: string) =>
    lines && (
      <Figure>
        <NumberGlide value={courtSummary(lines, resourceId).bookingMinor} format={money} step={MINOR_PER_MAJOR} />
      </Figure>
    )
  const single = order.bookings.length === 1 ? order.bookings[0] : undefined
  // Each court may have its own time (one block per court): the heading names the shared window, else the day.
  const [first] = order.bookings
  const shared = order.bookings.every(
    (booking) => booking.startMinute === first?.startMinute && booking.endMinute === first.endMinute,
  )
  const heading = (
    <Grow>
      <Typography variant="h2" component="p">
        {t('checkout.booking', {
          activity: order.activity.name,
          resource: single ? single.resource.name : t('checkout.courtCount', { count: order.bookings.length }),
        })}
      </Typography>
      <Typography variant="caption" component="p">
        {shared && first
          ? t('checkout.when', {
              when: formatBookingWhen(order.date, first.startMinute, first.endMinute, i18n.language),
              minutes: first.minutes,
            })
          : formatBookingDay(order.date, i18n.language)}
      </Typography>
    </Grow>
  )
  if (single)
    return (
      <BookingRow off={off}>
        <CourtIcon />
        {heading}
        <Typography variant="subtitle1" component="span">
          {price(single.resource.id)}
        </Typography>
      </BookingRow>
    )
  return (
    <OrderCard off={off}>
      <OrderHeader>
        <CourtIcon />
        {heading}
      </OrderHeader>
      <CourtRows>
        {order.bookings.map(({ id, resource, startMinute, endMinute }) => (
          <CourtRow key={id}>
            <span>
              {t('checkout.courtRow', {
                resource: resource.name,
                from: formatMinute(startMinute),
                to: formatMinute(endMinute),
              })}
            </span>
            {price(resource.id)}
          </CourtRow>
        ))}
      </CourtRows>
    </OrderCard>
  )
}
