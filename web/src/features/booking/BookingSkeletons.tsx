import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { mockupTokens, tokens } from 'src/app/tokens'

import { PanelCard } from './BookingView.styles'
import { CourtHead, CourtList, CourtSection, TimesGrid } from './CourtTimes.styles'

const { booking } = mockupTokens
const COURT_ROWS = 6

// Mockup .bk-sk-tl: a label and a band per court.
const TimelineRows = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `${String(booking.skeletonLabelColumn)}px minmax(0, 1fr)`,
  gap: theme.spacing(4, 5),
  alignItems: 'center',
}))

// G9: the timeline's shape while the day loads.
export const TimelineSkeleton = () => {
  const { t } = useTranslation()
  return (
    <PanelCard role="status" aria-busy="true" aria-label={t('common.loading')}>
      <Skeleton variant="rounded" width="30%" height={booking.skeletonLine} />
      <TimelineRows>
        {Array.from({ length: COURT_ROWS }, (_, row) => [
          <Skeleton
            key={`label-${String(row)}`}
            variant="rounded"
            width={booking.skeletonLabel}
            height={booking.skeletonLine}
          />,
          <Skeleton key={`run-${String(row)}`} variant="rounded" height={booking.rowHeight} />,
        ])}
      </TimelineRows>
    </PanelCard>
  )
}

// G9: the courts' shape while their times load: a name and a row of chips each.
export const CourtTimesSkeleton = ({ courts, beside }: { courts: number; beside: boolean }) => {
  const { t } = useTranslation()
  return (
    <CourtList beside={beside} role="status" aria-busy="true" aria-label={t('common.loading')}>
      {Array.from({ length: courts }, (_, court) => (
        <CourtSection key={court} as="div" beside={beside} full={false} step={null}>
          <CourtHead beside={beside}>
            <Skeleton variant="rounded" width={booking.skeletonLabel} height={booking.skeletonLine} />
          </CourtHead>
          <TimesGrid beside={beside}>
            {Array.from({ length: booking.timeColumns }, (_, chip) => (
              <Skeleton key={chip} variant="rounded" height={tokens.space.minTarget} />
            ))}
          </TimesGrid>
        </CourtSection>
      ))}
    </CourtList>
  )
}
