import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Skeleton } from '@mui/material'
import { useQueries } from '@tanstack/react-query'

import { getReceptionBookingsGetQueryOptions } from 'src/api/endpoints/reception-bookings/reception-bookings'
import { RECEPTION_CALENDAR_ROUTE } from 'src/app/routes'
import { WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { formatBookingWhen } from 'src/utils/bookingFormat'

import { UpcomingLinks } from './Holdings.styles'

// The refusal G-V9 does not draw (one deviation line): the bookings not yet played that stand on the pass, each a link
// to its panel. Cancel them or give the uses back; a move would draw from the same pass again.
export const UpcomingUsesNote = ({ bookingIds }: { bookingIds: readonly string[] }) => {
  const { t, i18n } = useTranslation()
  const bookings = useQueries({
    queries: bookingIds.map((bookingId) => getReceptionBookingsGetQueryOptions(bookingId)),
  })
  return (
    <>
      <WarnNote>{t('errors.PASS_HAS_UPCOMING_USES')}</WarnNote>
      <UpcomingLinks>
        {bookings.map(({ data }, index) => (
          <li key={bookingIds[index]}>
            <LoadSwap inline loading={!data} skeleton={<Skeleton variant="text" width="60%" />}>
              {data && (
                <Link
                  to={`${RECEPTION_CALENDAR_ROUTE}?${new URLSearchParams({
                    booking: data.id,
                    date: data.date,
                    activity: data.activity.id,
                  }).toString()}`}
                >
                  {`${formatBookingWhen(data.date, data.startMinute, data.endMinute, i18n.language)} · ${data.resource.name}`}
                </Link>
              )}
            </LoadSwap>
          </li>
        ))}
      </UpcomingLinks>
    </>
  )
}
