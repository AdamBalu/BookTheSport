import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Typography } from '@mui/material'

import { ChevronRightIcon } from 'src/components/icons/icons'

import { BadgeList } from './BadgeList'
import { payableOnline } from './myBookings.badges'
import { myOrderPath } from './myBookings.queries'
import { CardLink, CardText, CourtRow, CourtRows, PayCard, PayCardLink } from './MyBookingsView.styles'
import { courtBadge, courtState, orderBadges, sharedWhen } from './myOrder.badges'
import { PayOrderButton } from './PayOrderButton'
import { useBookingCopy } from './useBookingCopy'

import type { MyOrderSummaryDto } from 'src/api/model'

// screen-account-bookings G42, G43: an order of several courts as it was ordered. Its courts share the heading while
// they share a time and a state; otherwise each is a row with its own state. One total, one payment state, one
// "Zaplatit online" (the api charges the whole order), and the card opens every court.
export const OrderCard = ({ order, online }: { order: MyOrderSummaryDto; online: boolean }) => {
  const { t } = useTranslation()
  const copy = useBookingCopy()
  const { bookings } = order
  const [first] = bookings
  if (!first) return null
  const { sameDay, sameTime } = sharedWhen(bookings)
  const sameState = bookings.every((booking) => courtState(booking, copy.now) === courtState(first, copy.now))
  const activity = [...new Set(bookings.map((booking) => booking.activity.name))].join(', ')
  const courts = copy.courts(bookings.map((booking) => booking.resource.name))
  const path = myOrderPath(order.orderId)
  const content = (
    <>
      <CardText>
        {sameDay && (
          <Typography variant="caption" component="p">
            {copy.day(first.date)}
          </Typography>
        )}
        {sameTime && sameState ? (
          <>
            <Typography variant="h2" component="p" className="tnum">
              {copy.window(first.startMinute, first.endMinute)}
            </Typography>
            <Typography variant="caption" component="p">
              {t('myBookings.booking', { activity, resource: courts })}
            </Typography>
          </>
        ) : (
          <>
            <Typography variant="caption" component="p">
              {activity}
            </Typography>
            <CourtRows>
              {bookings.map((booking) => {
                const badge = courtBadge(booking, copy.now)
                return (
                  <CourtRow key={booking.id}>
                    <Typography variant="subtitle1" component="span" className="tnum">
                      {t('myBookings.order.court', {
                        when: sameDay
                          ? copy.window(booking.startMinute, booking.endMinute)
                          : copy.when(booking.date, booking.startMinute, booking.endMinute),
                        resource: booking.resource.name,
                      })}
                    </Typography>
                    {badge && <BadgeList badges={[badge]} />}
                  </CourtRow>
                )
              })}
            </CourtRows>
          </>
        )}
        {order.totalMinor > 0 && (
          <Typography variant="caption" component="p" className="tnum">
            {t('myBookings.order.total', { price: copy.money(order.totalMinor) })}
          </Typography>
        )}
        <BadgeList badges={orderBadges(order, copy.now)} />
      </CardText>
      <ChevronRightIcon />
    </>
  )
  if (online && bookings.some((booking) => payableOnline(booking)))
    return (
      <PayCard>
        <PayCardLink to={path}>{content}</PayCardLink>
        <PayOrderButton orderId={order.orderId} label={t('payOnline.action')} size="small" onCard />
      </PayCard>
    )
  return (
    <CardLink component={Link} to={path}>
      {content}
    </CardLink>
  )
}
