import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { ChevronRightIcon, CourtIcon } from 'src/components/icons/icons'
import { StaggerGroup } from 'src/components/motion/StaggerGroup'
import { formatBookingDay, weekdayIndex } from 'src/utils/bookingFormat'
import { pickerPath } from 'src/utils/bookingPaths'
import { formatMinute } from 'src/utils/localTime'

import { Check, Grow, NearestGrid, Stack, TapCard } from './DayStates.styles'

import type { AlternativesDto, NearestTimeDto } from 'src/api/model'

type AlternativesProps = {
  activityId: string
  date: string
  alternatives: AlternativesDto
  linkTo: (nearest: NearestTimeDto) => string
}

// BKG-15 on a sold-out day: the nearest free times (each opens its day with that time chosen) and the other sports
// with space that day.
export const Alternatives = ({ activityId, date, alternatives, linkTo }: AlternativesProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  return (
    <>
      {alternatives.nearest.length > 0 && (
        <Stack aria-labelledby={`nearest-${activityId}`}>
          <Typography id={`nearest-${activityId}`} variant="subtitle1" component="h2">
            {t('booking.nearest.title')}
          </Typography>
          <NearestGrid as={StaggerGroup}>
            {alternatives.nearest.map((nearest) => (
              <TapCard key={`${nearest.startsAt}-${nearest.resourceId}`} to={linkTo(nearest)}>
                <Grow>
                  <Typography variant="h2" component="span">
                    {t('booking.nearest.when', {
                      day: formatBookingDay(nearest.date, i18n.language),
                      time: formatMinute(nearest.startMinute),
                    })}
                  </Typography>
                  <Typography variant="caption" component="span">
                    {nearest.priceMinor === null
                      ? t('booking.nearest.detailsUnpriced', {
                          resource: nearest.resourceName,
                          minutes: nearest.minutes,
                        })
                      : t('booking.nearest.details', {
                          resource: nearest.resourceName,
                          minutes: nearest.minutes,
                          price: money(nearest.priceMinor),
                        })}
                  </Typography>
                </Grow>
                <Check aria-hidden />
              </TapCard>
            ))}
          </NearestGrid>
        </Stack>
      )}
      {alternatives.otherActivities.map((other) => (
        <TapCard key={other.activityId} to={pickerPath(other.activityId, date)}>
          <CourtIcon />
          <Grow>
            <Typography variant="subtitle1" component="span">
              {t('booking.other.title', {
                activity: other.name,
                on: t(`booking.dayOn.${String(weekdayIndex(date))}`),
                count: other.freeCount,
              })}
            </Typography>
            <Typography variant="caption" component="span">
              {other.firstStartMinutes.map(formatMinute).join(', ')}
            </Typography>
          </Grow>
          <ChevronRightIcon />
        </TapCard>
      ))}
    </>
  )
}
