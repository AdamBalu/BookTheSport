import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { useBookingAvailabilityGetActivities } from 'src/api/endpoints/booking-availability/booking-availability'
import { mockupTokens } from 'src/app/tokens'
import { CourtIcon } from 'src/components/icons/icons'
import { pickerPath } from 'src/utils/bookingPaths'

import { ActivityCard, Cards, Section, SkeletonCard } from './ActivityCards.styles'

import type { BookingActivityDto } from 'src/api/model'

const { booking } = mockupTokens
const SKELETON_CARDS = 4

const todayKey = ({ state }: BookingActivityDto['today']) =>
  state === 'free' ? 'todayFree' : state === 'sold_out' ? 'todayFull' : 'todayClosed'

// screen-public-home "Rezervovat" (G11): a card per bookable activity, "6 kurtů · dnes 2 volné" / "dnes plno" /
// "dnes zavřeno" (D1: the free count of the picker's date chips), each opening its picker.
export const ActivityCards = () => {
  const { t } = useTranslation()
  const activities = useBookingAvailabilityGetActivities()
  if (activities.isError || activities.data?.length === 0) return null
  return (
    <Section aria-labelledby="book-activities">
      <Typography id="book-activities" variant="subtitle1" component="h2">
        {t('publicHome.activities.title')}
      </Typography>
      {activities.data ? (
        <Cards>
          {activities.data.map((activity) => (
            <ActivityCard key={activity.id} to={pickerPath(activity.id)}>
              <CourtIcon />
              <Typography variant="h2" component="span">
                {activity.name}
              </Typography>
              <Typography variant="caption" component="span">
                {t('publicHome.activities.line', {
                  courts: t('publicHome.activities.courts', { count: activity.resourceCount }),
                  today: t(`publicHome.activities.${todayKey(activity.today)}`, { count: activity.today.freeCount }),
                })}
              </Typography>
            </ActivityCard>
          ))}
        </Cards>
      ) : (
        <Cards role="status" aria-busy="true" aria-label={t('common.loading')}>
          {Array.from({ length: SKELETON_CARDS }, (_, index) => (
            <SkeletonCard key={index}>
              <Skeleton variant="rounded" width={booking.activityIcon} height={booking.activityIcon} />
              <Skeleton variant="rounded" width="55%" height={booking.skeletonLine} />
              <Skeleton variant="rounded" width="80%" height={booking.skeletonLine} />
            </SkeletonCard>
          ))}
        </Cards>
      )}
    </Section>
  )
}
