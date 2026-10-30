import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Typography } from '@mui/material'

import { ChevronRightIcon } from 'src/components/icons/icons'

import { BookingBadges } from './BookingBadges'
import { isActive } from './myBookings.badges'
import { myBookingPath } from './myBookings.queries'
import { CardLink, CardText } from './MyBookingsView.styles'
import { useBookingCopy } from './useBookingCopy'

import type { MyBookingSummaryDto } from 'src/api/model'

// screen-account-bookings card: day, window, activity · court, the other courts of its order (G42), the badges.
export const BookingCard = ({ booking }: { booking: MyBookingSummaryDto }) => {
  const { t } = useTranslation()
  const copy = useBookingCopy()
  const siblings = isActive(booking.status) ? booking.siblings.map((sibling) => sibling.resourceName) : []
  return (
    <CardLink component={Link} to={myBookingPath(booking.id)}>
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
        {siblings.length > 0 && (
          <Typography variant="caption" component="p">
            {t('myBookings.with', { courts: copy.courts(siblings) })}
          </Typography>
        )}
        <BookingBadges booking={booking} />
      </CardText>
      <ChevronRightIcon />
    </CardLink>
  )
}
