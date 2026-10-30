import { Typography } from '@mui/material'

import { StatusBadge } from 'src/components/StatusBadge'
import { formatMinute } from 'src/utils/localTime'

import { bookingBadges } from './customerCard.bookings'
import { Badges, Item, ItemText, TimeCell } from './CustomerCardView.styles'
import { useCardCopy } from './useCardCopy'

import type { CustomerBookingDto } from 'src/api/model'

// One booking line of the card and of its history (mockup .list .item): the start and the day, "Squash · Kurt 2 ·
// 60 min", then its payment or status badges.
export const BookingRow = ({ booking, wide = false }: { booking: CustomerBookingDto; wide?: boolean }) => {
  const copy = useCardCopy()
  const { t } = copy
  return (
    <Item>
      <TimeCell wide={wide}>
        <Typography variant="subtitle1">{formatMinute(booking.startMinute)}</Typography>
        <Typography variant="caption" component="p">
          {copy.day(booking.date)}
        </Typography>
      </TimeCell>
      <ItemText>
        <Typography variant="subtitle1" noWrap>
          {copy.join(
            booking.activityName,
            booking.resourceName,
            t('customerCard.booking.minutes', { count: booking.minutes }),
          )}
        </Typography>
      </ItemText>
      <Badges>
        {bookingBadges(booking).map(({ key, tone, minor }) => (
          <StatusBadge key={key} tone={tone}>
            {t(key, minor === undefined ? {} : { price: copy.money(minor) })}
          </StatusBadge>
        ))}
      </Badges>
    </Item>
  )
}
