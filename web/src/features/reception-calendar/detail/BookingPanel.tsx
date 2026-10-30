import { useTranslation } from 'react-i18next'
import { Button, IconButton, Skeleton, Typography, useMediaQuery } from '@mui/material'

import { useReceptionBookingsGet } from 'src/api/endpoints/reception-bookings/reception-bookings'
import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { CloseIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'

import { PanelCard, PanelDrawer, PanelTitle, Tight } from './BookingPanel.styles'
import { BookingPanelBody } from './BookingPanelBody'

import type { KeyboardEvent } from 'react'
import type { ReceptionBookingDto } from 'src/api/model'

const { receptionCalendar: cal, space } = mockupTokens

type BookingPanelProps = {
  bookingId: string
  changed: boolean
  moving: boolean
  onClose: () => void
  onMove: (booking: ReceptionBookingDto) => void
  onCancelMove: () => void
  onChanged: () => void
  // An action starts: the "changed" note has been read.
  onAct: () => void
}

type Badge = { tone: 'done' | 'pending' | 'neutral' | 'danger' | 'accent'; key: string }

// The state badge (G-R19): an active booking reads its payment, any other its state.
const badgeOf = ({ status, origin, payment }: ReceptionBookingDto): Badge => {
  if (origin === 'imported_history' || status === 'completed') return { tone: 'neutral', key: 'completed' }
  if (status === 'held') return { tone: 'neutral', key: 'held' }
  if (status === 'cancelled') return { tone: 'neutral', key: 'cancelled' }
  if (status === 'expired') return { tone: 'neutral', key: 'expired' }
  if (status === 'no_show') return { tone: 'danger', key: 'noShow' }
  if (status === 'checked_in') return { tone: 'done', key: 'checkedIn' }
  if (payment.state === 'paid') return { tone: 'accent', key: 'paid' }
  return payment.state === 'partly_paid' ? { tone: 'pending', key: 'partlyPaid' } : { tone: 'pending', key: 'unpaid' }
}

const PanelSkeleton = () => (
  <>
    <Skeleton variant="rounded" height={space.listItemHeight} />
    <Tight>
      <Skeleton variant="text" />
      <Skeleton variant="text" />
    </Tight>
    <Skeleton variant="rounded" height={space.listItemHeight * 2} />
  </>
)

// screen-reception-booking-detail: the side panel beside the grid, below 1100 px a right drawer over it (G-R9). Reading
// it is a logged view (booking_view), so it is asked for only when it opens (§2.8); a stale one is refused by the api
// and read again rather than polled.
export const BookingPanel = ({
  bookingId,
  changed,
  moving,
  onClose,
  onMove,
  onCancelMove,
  onChanged,
  onAct,
}: BookingPanelProps) => {
  const { t } = useTranslation()
  const wide = useMediaQuery(`(min-width: ${px(cal.panelWide)})`, { noSsr: true })
  const query = useReceptionBookingsGet(bookingId, { query: { refetchOnWindowFocus: false } })
  const booking = query.data
  const body = () => {
    if (booking)
      return (
        <BookingPanelBody
          booking={booking}
          reading={query.isFetching}
          changed={changed}
          moving={moving}
          onMove={() => {
            onMove(booking)
          }}
          onCancelMove={onCancelMove}
          onChanged={onChanged}
          onAct={onAct}
        />
      )
    if (query.isError)
      return (
        <>
          <Typography variant="body1">{t('receptionBooking.panel.loadError')}</Typography>
          <Button
            variant="text"
            size="small"
            onClick={() => {
              void query.refetch()
            }}
          >
            {t('receptionCalendar.retry')}
          </Button>
        </>
      )
    return <PanelSkeleton />
  }
  const badge = booking && badgeOf(booking)
  const card = (
    <PanelCard
      aria-label={t('receptionBooking.panel.title')}
      onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
        if (event.key === 'Escape' && !moving) onClose()
      }}
    >
      <PanelTitle>
        <Typography variant="h2" component="h2">
          {t('receptionBooking.panel.title')}
        </Typography>
        {badge && <StatusBadge tone={badge.tone}>{t(`receptionBooking.panel.badge.${badge.key}`)}</StatusBadge>}
        <IconButton aria-label={t('receptionBooking.panel.close')} onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </PanelTitle>
      {body()}
    </PanelCard>
  )
  if (wide) return card
  return (
    <PanelDrawer anchor="right" open={!moving} onClose={onClose}>
      {card}
    </PanelDrawer>
  )
}
