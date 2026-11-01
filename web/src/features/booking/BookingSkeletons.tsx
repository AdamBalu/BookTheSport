import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { mockupTokens } from 'src/app/tokens'

import { Between, Column, Controls, Page, SportHeading } from './BookingView.styles'
import { ChipRow, ChipsBlock, ChipSkeleton } from './DateChips.styles'
import { DayRow, DENSE } from './DayColumn.styles'
import { TimelineCard } from './Timeline.styles'
import { useCalendarLayout } from './useCalendarLayout'

const { booking, calendar } = mockupTokens
const COURT_ROWS = 6
const DAY_ROWS = 7
const WEEK = 7

// Mockup .bk-sk-tl: a label and a band per court, at the calendar's own rows, so nothing moves when it arrives.
const TimelineRows = styled('div', { shouldForwardProp: (prop) => prop !== 'wide' })<{ wide: boolean }>(
  ({ theme, wide }) => ({
    display: 'grid',
    gridTemplateColumns: `${String(booking.skeletonLabelColumn)}px minmax(0, 1fr)`,
    columnGap: theme.spacing(5),
    rowGap: wide ? calendar.rowGapWide : booking.rowGap,
    gridAutoRows: wide ? calendar.rowHeightWide : calendar.rowHeight,
    alignItems: 'center',
    paddingTop: calendar.headerRow + (wide ? calendar.rowGapWide : booking.rowGap),
    '& > .run': { alignSelf: 'stretch', height: 'auto' },
  }),
)

// G9: the timeline's shape while the day loads.
export const TimelineSkeleton = () => {
  const { t } = useTranslation()
  const { vertical, wide } = useCalendarLayout()
  return (
    <TimelineCard flat={vertical} role="status" aria-busy="true" aria-label={t('common.loading')}>
      {!vertical && (
        <Typography variant="subtitle1" component="p">
          <Skeleton variant="text" width="30%" />
        </Typography>
      )}
      <TimelineRows wide={wide}>
        {Array.from({ length: COURT_ROWS }, (_, row) => [
          <Skeleton
            key={`label-${String(row)}`}
            variant="rounded"
            width={booking.skeletonLabel}
            height={booking.skeletonLine}
          />,
          <Skeleton key={`run-${String(row)}`} className="run" variant="rounded" />,
        ])}
      </TimelineRows>
      <Typography variant="caption" component="p">
        <Skeleton variant="text" width="60%" />
      </Typography>
    </TimelineCard>
  )
}

const ModeBone = styled(Skeleton)(({ theme }) => ({
  width: booking.skeletonMode,
  height: booking.skeletonModeHeight,
  [theme.breakpoints.down('sm')]: { width: '100%' },
}))

// The picker's shape before its sport is known: the title, the week of chips and the calendar.
export const PickerSkeleton = () => (
  <Page>
    <Column as="div">
      <Controls>
        <SportHeading variant="h1">
          <Skeleton variant="rounded" width={booking.skeletonTitle} height={booking.skeletonTitleHeight} />
        </SportHeading>
        <Between>
          <ChipsBlock>
            <ChipRow>
              {Array.from({ length: WEEK }, (_, index) => (
                <ChipSkeleton key={index} variant="rounded" />
              ))}
            </ChipRow>
          </ChipsBlock>
          <ModeBone variant="rounded" />
        </Between>
      </Controls>
      <TimelineSkeleton />
    </Column>
  </Page>
)

const ChipBone = styled(Skeleton)({
  height: booking.dayTouchHeight,
  borderRadius: booking.dayChipRadius,
  [DENSE]: { height: booking.dayChipHeight },
})

// G9: a day column's shape while it loads: a time and its count per row.
export const DayRowsSkeleton = () => {
  const { t } = useTranslation()
  return (
    <div role="status" aria-busy="true" aria-label={t('common.loading')}>
      {Array.from({ length: DAY_ROWS }, (_, row) => (
        <DayRow key={row}>
          <ChipBone variant="rounded" />
          <ChipBone variant="rounded" />
        </DayRow>
      ))}
    </div>
  )
}
