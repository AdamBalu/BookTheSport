import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useBookingAvailabilityGetActivities } from 'src/api/endpoints/booking-availability/booking-availability'
import { ChevronRightIcon } from 'src/components/icons/icons'
import { SportIcon } from 'src/components/icons/SportIcon'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { pickerPath } from 'src/utils/bookingPaths'

import {
  Availability,
  Heading,
  Section,
  Tile,
  TileIcon,
  TileName,
  Tiles,
  TileText,
  TileTop,
} from './ActivityCards.styles'
import { activityTileLayout } from './activityTile.layout'
import { ActivityTilesSkeleton } from './ActivityTilesSkeleton'

import type { BookingActivityDto } from 'src/api/model'

const todayKey = ({ state }: BookingActivityDto['today']) =>
  state === 'free' ? 'todayFree' : state === 'sold_out' ? 'todayFull' : 'todayClosed'

// screen-public-home "Rezervovat" (H1–H11): a tile per bookable activity opening its picker, with its courts and
// today's free count (D1: the picker's date chips); a full or closed sport keeps its tile, only muted.
export const ActivityCards = () => {
  const { t } = useTranslation()
  const headingId = useId()
  const activities = useBookingAvailabilityGetActivities()
  if (activities.isError || activities.data?.length === 0) return null
  return (
    <Section aria-labelledby={headingId}>
      <Heading id={headingId}>{t('publicHome.activities.title')}</Heading>
      <LoadSwap
        loading={activities.isPending}
        skeleton={<ActivityTilesSkeleton label={t('publicHome.activities.loading')} />}
      >
        {activities.data && (
          <Tiles>
            {activities.data.map((activity, index, all) => {
              const off = activity.today.state !== 'free'
              const infoId = `${headingId}-${activity.id}`
              const { wide, roomy } = activityTileLayout(index, all.length)
              return (
                <Tile
                  key={activity.id}
                  wide={wide}
                  to={pickerPath(activity.id)}
                  aria-label={t('publicHome.activities.book', { name: activity.name })}
                  aria-describedby={infoId}
                >
                  <TileIcon muted={off} roomy={roomy}>
                    <SportIcon preset={activity.sportPreset} />
                  </TileIcon>
                  <TileText id={infoId}>
                    <TileTop>
                      <TileName>{activity.name}</TileName>
                      <Typography variant="caption" component="span">
                        {t('publicHome.activities.courts', { count: activity.resourceCount })}
                      </Typography>
                    </TileTop>
                    <Availability muted={off}>
                      {t(`publicHome.activities.${todayKey(activity.today)}`, { count: activity.today.freeCount })}
                    </Availability>
                  </TileText>
                  <ChevronRightIcon />
                </Tile>
              )
            })}
          </Tiles>
        )}
      </LoadSwap>
    </Section>
  )
}
