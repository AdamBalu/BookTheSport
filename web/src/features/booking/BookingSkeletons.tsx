import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { mockupTokens, tokens } from 'src/app/tokens'

import { PanelCard } from './BookingView.styles'
import { DayChips, DayRow } from './DayColumn.styles'

const { booking } = mockupTokens
const COURT_ROWS = 6
const DAY_ROWS = 7
const DAY_ROW_CHIPS = 3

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

const ChipBone = styled(Skeleton)({
  height: tokens.space.minTarget,
  borderRadius: booking.dayChipRadius,
  '@media (pointer: fine)': { height: booking.dayChipHeight },
})

// G9: a day column's shape while it loads: a time and its courts per row.
export const DayRowsSkeleton = () => {
  const { t } = useTranslation()
  return (
    <div role="status" aria-busy="true" aria-label={t('common.loading')}>
      {Array.from({ length: DAY_ROWS }, (_, row) => (
        <DayRow key={row}>
          <ChipBone variant="rounded" />
          <DayChips>
            {Array.from({ length: DAY_ROW_CHIPS }, (_, chip) => (
              <ChipBone key={chip} variant="rounded" width={booking.dayChipSkeleton} />
            ))}
          </DayChips>
        </DayRow>
      ))}
    </div>
  )
}
