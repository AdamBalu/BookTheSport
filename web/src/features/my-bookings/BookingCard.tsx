import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Typography } from '@mui/material'

import { ChevronRightIcon } from 'src/components/icons/icons'

import { BookingBadges } from './BookingBadges'
import { benefitStage, payableOnline } from './myBookings.badges'
import { myBookingPath } from './myBookings.queries'
import { CardLink, CardText, PayCard, PayCardLink } from './MyBookingsView.styles'
import { PayOrderButton } from './PayOrderButton'
import { useBookingCopy } from './useBookingCopy'

import type { MyBookingSummaryDto } from 'src/api/model'

// screen-account-bookings card of a one-court order: day, window, activity · court, the cards used once visited (G-B8),
// the badges. Several courts are one OrderCard (G42).
export const BookingCard = ({ booking, online }: { booking: MyBookingSummaryDto; online: boolean }) => {
  const { t } = useTranslation()
  const copy = useBookingCopy()
  const content = (
    <>
      <CardText>
        <Typography variant="caption" component="p">
          {copy.day(booking.date)}
        </Typography>
        <Typography variant="h2" component="p" className="tnum">
          {copy.window(booking.startMinute, booking.endMinute)}
        </Typography>
        <Typography variant="caption" component="p">
          {t('myBookings.booking', { activity: booking.activity.name, resource: booking.resource.name })}
        </Typography>
        {booking.benefit && benefitStage(booking) === 'visited' && (
          <Typography variant="caption" component="p">
            {t('myBookings.benefitUsed', {
              used: booking.benefit.cardsUsed,
              count: booking.benefit.cardsDeclared,
              name: booking.benefit.providerName,
            })}
          </Typography>
        )}
        <BookingBadges booking={booking} />
      </CardText>
      <ChevronRightIcon />
    </>
  )
  if (online && payableOnline(booking))
    return (
      <PayCard>
        <PayCardLink to={myBookingPath(booking.id)}>{content}</PayCardLink>
        <PayOrderButton orderId={booking.orderId} label={t('payOnline.action')} size="small" onCard />
      </PayCard>
    )
  return (
    <CardLink component={Link} to={myBookingPath(booking.id)}>
      {content}
    </CardLink>
  )
}
