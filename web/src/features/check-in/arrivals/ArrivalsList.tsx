import { useTranslation } from 'react-i18next'
import { Card, Skeleton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon, BookingsIcon, CheckIcon, ChevronRightIcon, ClockIcon } from 'src/components/icons/icons'
import { ListRow, ListRowButton, ListSurface } from 'src/components/ListSurface.styles'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { StaggerGroup } from 'src/components/motion/StaggerGroup'
import { StateIcon } from 'src/components/StateIcon'
import { StatusBadge } from 'src/components/StatusBadge'
import { HiddenText } from 'src/components/visuallyHidden'
import { formatMinute } from 'src/utils/localTime'

import { TimeColumn } from '../CheckInView.styles'

import type { UseQueryResult } from '@tanstack/react-query'
import type { ArrivalDto, ArrivalsDto } from 'src/api/model'

const { checkIn: ck } = mockupTokens
const SKELETON_ROWS = [0, 1, 2]

const Grow = styled('div')({ flex: 1, minWidth: 0 })
// Mockup .list .item.rc-active: the booking open in the result.
const ArrivalRow = styled(ListRowButton)(({ theme }) => ({
  '&&[aria-current="true"]': {
    backgroundColor: theme.vars.palette.accentTint,
    boxShadow: `inset 0 0 0 ${px(ck.tickLine)} ${theme.vars.palette.primary.main}`,
  },
}))

type ArrivalsListProps = {
  arrivals: UseQueryResult<ArrivalsDto, unknown>
  // A picked customer's name: the list is theirs for today.
  pickedName: string | null
  openBookingId: string | null
  onOpen: (arrival: ArrivalDto) => void
}

const useCaption = () => {
  const { t } = useTranslation()
  return (arrival: ArrivalDto, mode: ArrivalsDto['mode']) =>
    [
      arrival.resourceName,
      arrival.benefit
        ? t('checkIn.benefit.mark', { cards: arrival.benefit.cards, provider: arrival.benefit.providerName })
        : t(`checkIn.arrivals.payment.${arrival.payment.state}`),
      ...(mode === 'everyone' && arrival.needsCheckIn && !arrival.checkedIn ? [t('checkIn.arrivals.waiting')] : []),
    ].join(' · ')
}

// G-K2: who is expected in the next hour, by start then name, or a picked customer's bookings today (G-K9).
const ArrivalsContent = ({ arrivals, pickedName, openBookingId, onOpen }: ArrivalsListProps) => {
  const { t } = useTranslation()
  const caption = useCaption()
  if (arrivals.isPending) return null
  if (arrivals.isError)
    return (
      <Card>
        <EmptyBlock>
          <StateIcon warn>
            <AlertIcon />
          </StateIcon>
          <Typography variant="subtitle1">{t('checkIn.arrivals.failed')}</Typography>
          <Button loading={arrivals.isFetching} variant="text" size="small" onClick={() => void arrivals.refetch()}>
            {t('checkIn.arrivals.retry')}
          </Button>
        </EmptyBlock>
      </Card>
    )
  const items = arrivals.data.items
  if (items.length === 0)
    return (
      <Card>
        <EmptyBlock>
          {pickedName ? <BookingsIcon /> : <ClockIcon />}
          <Typography variant="subtitle1">
            {pickedName ? t('checkIn.arrivals.noBooking', { name: pickedName }) : t('checkIn.arrivals.empty')}
          </Typography>
        </EmptyBlock>
      </Card>
    )
  const mode = arrivals.data.mode
  return (
    <>
      <ListSurface as={StaggerGroup}>
        {items.map((arrival) => (
          <ArrivalRow
            key={arrival.bookingId}
            aria-current={arrival.bookingId === openBookingId}
            onClick={() => {
              onOpen(arrival)
            }}
          >
            <TimeColumn className="tnum">{formatMinute(arrival.startMinute)}</TimeColumn>
            <Grow>
              <Typography variant="subtitle1">{arrival.customerName}</Typography>
              <Typography variant="caption" component="p">
                {caption(arrival, mode)}
              </Typography>
            </Grow>
            {arrival.checkedIn && (
              <StatusBadge tone="done" aria-label={t('checkIn.panel.done')}>
                <CheckIcon />
              </StatusBadge>
            )}
            <ChevronRightIcon />
          </ArrivalRow>
        ))}
      </ListSurface>
      {pickedName && items.length > 1 && (
        <Typography variant="caption" component="p">
          {t('checkIn.arrivals.pick')}
        </Typography>
      )}
    </>
  )
}

const ArrivalsSkeleton = () => {
  const { t } = useTranslation()
  return (
    <ListSurface>
      <HiddenText role="status">{t('checkIn.arrivals.loading')}</HiddenText>
      {SKELETON_ROWS.map((row) => (
        <ListRow key={row} aria-hidden>
          <Skeleton variant="text" width={ck.timeColumn} />
          <Grow>
            <Skeleton variant="text" width={ck.arrivalSkeletonName} />
            <Skeleton variant="text" width={ck.arrivalSkeletonLine} />
          </Grow>
        </ListRow>
      ))}
    </ListSurface>
  )
}

export const ArrivalsList = (props: ArrivalsListProps) => (
  <LoadSwap loading={props.arrivals.isPending} skeleton={<ArrivalsSkeleton />}>
    <ArrivalsContent {...props} />
  </LoadSwap>
)
