import { BadgeList } from './BadgeList'
import { cardBadges } from './myBookings.badges'

import type { MyBookingSummaryDto } from 'src/api/model'

type BookingBadgesProps = { booking: Pick<MyBookingSummaryDto, 'status' | 'payment' | 'fee' | 'endsAt' | 'benefit'> }

export const BookingBadges = ({ booking }: BookingBadgesProps) => <BadgeList badges={cardBadges(booking)} />
