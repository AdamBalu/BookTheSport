import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

import { PanelCard } from './BookingView.styles'

const { booking } = mockupTokens
const COURT_ROWS = 6
const CHIP_ROWS = 4

// Mockup .bk-sk-tl: a label and a band per court.
const TimelineRows = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `${String(booking.skeletonLabelColumn)}px minmax(0, 1fr)`,
  gap: theme.spacing(4, 5),
  alignItems: 'center',
}))

const ChipRows = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `repeat(${String(booking.chipColumns)}, minmax(0, 1fr))`,
  gap: theme.spacing(booking.chipGap / 2),
  marginTop: theme.spacing(layout.gap),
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

// G9: the start-time grid's shape while it loads.
export const ChipGridSkeleton = () => {
  const { t } = useTranslation()
  return (
    <ChipRows role="status" aria-busy="true" aria-label={t('common.loading')}>
      {Array.from({ length: CHIP_ROWS * booking.chipColumns }, (_, index) => (
        <Skeleton key={index} variant="rounded" height={booking.chipHeight} />
      ))}
    </ChipRows>
  )
}
