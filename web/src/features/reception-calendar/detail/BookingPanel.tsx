import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton, Skeleton, Slide, Typography, useMediaQuery } from '@mui/material'

import { useReceptionBookingsGet } from 'src/api/endpoints/reception-bookings/reception-bookings'
import { motion, reducedMotionQuery } from 'src/app/motion'
import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { benefitPending } from 'src/components/booking-fees/benefitState'
import { Tight } from 'src/components/booking-fees/FeeDialogParts.styles'
import { Button } from 'src/components/Button'
import { CloseIcon } from 'src/components/icons/icons'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { StatusBadge } from 'src/components/StatusBadge'
import { useElementSize } from 'src/components/useElementSize'

import { PanelBadgeFade, PanelCard, PanelDrawer, PanelMorph, PanelSlot, PanelTitle } from './BookingPanel.styles'
import { BookingPanelBody, type PanelDialog } from './BookingPanelBody'
import { PanelFade } from './PanelFade'
import { PanelSwap } from './PanelSwap'
import { useBookingSwap } from './useBookingSwap'

import type { KeyboardEvent, RefObject } from 'react'
import type { ReceptionBookingDto } from 'src/api/model'

const { receptionCalendar: cal, space } = mockupTokens

type BookingPanelProps = {
  bookingId: string
  // Asked to be open; a closing panel stays until its exit has finished.
  open: boolean
  // Its column has its full width.
  expanded: boolean
  slotRef: RefObject<HTMLDivElement | null>
  changed: boolean
  moving: boolean
  onClose: () => void
  onMove: (booking: ReceptionBookingDto) => void
  onCancelMove: () => void
  onChanged: () => void
  // An action starts: the "changed" note has been read.
  onAct: () => void
}

type Badge = { tone: 'done' | 'pending' | 'neutral' | 'danger' | 'accent' | 'benefit'; key: string }

// The state badge (G-R19): an active booking reads its payment, any other its state.
const badgeOf = ({ status, origin, payment, benefit }: ReceptionBookingDto): Badge => {
  if (origin === 'imported_history' || status === 'completed') return { tone: 'neutral', key: 'completed' }
  if (status === 'held') return { tone: 'neutral', key: 'held' }
  if (status === 'cancelled') return { tone: 'neutral', key: 'cancelled' }
  if (status === 'expired') return { tone: 'neutral', key: 'expired' }
  if (status === 'no_show') return { tone: 'danger', key: 'noShow' }
  if (status === 'checked_in') return { tone: 'done', key: 'checkedIn' }
  if (benefitPending(status, benefit)) return { tone: 'benefit', key: 'benefit' }
  if (payment.state === 'paid') return { tone: 'accent', key: 'paid' }
  return payment.state === 'partly_paid' ? { tone: 'pending', key: 'partlyPaid' } : { tone: 'pending', key: 'unpaid' }
}

const DRAWER_EASING = { enter: motion.ease, exit: motion.ease }

const PanelSkeleton = () => (
  <>
    <Skeleton variant="rounded" height={space.listItemHeight} />
    <Tight>
      <Skeleton variant="text" />
      <Skeleton variant="text" />
    </Tight>
    {cal.panelSkeletonBlocks.map((height, block) => (
      <Skeleton key={block} variant="rounded" height={height} />
    ))}
  </>
)

// screen-reception-booking-detail: the side panel beside the grid, below 1100 px a right drawer over it (G-R9). Reading
// it is a logged view (booking_view), so it is asked for only when it opens (§2.8); a stale one is refused by the api
// and read again rather than polled. Another booking stays in the same panel: only the content changes, the old one
// fading out first, so the panel holds one booking's words at any moment.
export const BookingPanel = ({
  bookingId,
  open,
  expanded,
  slotRef,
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
  const reduced = useMediaQuery(reducedMotionQuery, { noSsr: true })
  // Sections rise one by one only for the booking the panel itself just opened with.
  const [opening] = useState(!expanded)
  const { height, ref: contentRef } = useElementSize()
  const { shownId, leaving, swapped } = useBookingSwap(bookingId)
  const query = useReceptionBookingsGet(bookingId, { query: { refetchOnWindowFocus: false } })
  const shown = useReceptionBookingsGet(shownId, { query: { enabled: false } })
  const holding = useSkeletonHold(!shown.data && !query.isError)
  const booking = holding ? undefined : shown.data
  const [dialog, setDialog] = useState<{ bookingId: string; kind: PanelDialog } | null>(null)
  const body = () => {
    if (booking)
      return (
        <BookingPanelBody
          key={shownId}
          booking={booking}
          dialog={dialog?.bookingId === shownId ? dialog.kind : null}
          setDialog={(kind) => {
            setDialog(kind && { bookingId: shownId, kind })
          }}
          reading={query.isFetching}
          changed={changed && !leaving}
          moving={moving && !leaving}
          onMove={() => {
            onMove(booking)
          }}
          onCancelMove={onCancelMove}
          onChanged={onChanged}
          onAct={onAct}
        />
      )
    if (query.isError && !leaving)
      return (
        <>
          <Typography variant="body1">{t('receptionBooking.panel.loadError')}</Typography>
          <Button
            loading={query.isFetching}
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
    return (
      <LateSkeleton>
        <PanelSkeleton />
      </LateSkeleton>
    )
  }
  const badge = booking && badgeOf(booking)
  const card = (
    <PanelCard
      aria-label={t('receptionBooking.panel.title')}
      aria-hidden={open ? undefined : true}
      inert={!open}
      onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
        if (event.key === 'Escape' && !moving) onClose()
      }}
    >
      <PanelTitle>
        <Typography variant="h2" component="h2">
          {t('receptionBooking.panel.title')}
        </Typography>
        {badge && (
          <PanelBadgeFade key={shownId} className={leaving ? 'leaving' : undefined}>
            <StatusBadge tone={badge.tone}>{t(`receptionBooking.panel.badge.${badge.key}`)}</StatusBadge>
          </PanelBadgeFade>
        )}
        <IconButton aria-label={t('receptionBooking.panel.close')} onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </PanelTitle>
      <PanelMorph style={height > 0 ? { height } : undefined}>
        <div ref={contentRef}>
          <PanelSwap key={`${shownId}:${booking ? 'body' : 'wait'}`} rising={opening && !swapped} leaving={leaving}>
            {body()}
          </PanelSwap>
        </div>
      </PanelMorph>
    </PanelCard>
  )
  if (wide)
    return (
      <PanelSlot ref={slotRef} expanded={expanded}>
        {card}
      </PanelSlot>
    )
  return (
    <PanelDrawer
      anchor="right"
      open={open && !moving}
      onClose={onClose}
      transitionDuration={motion.state}
      slots={{ transition: reduced ? PanelFade : Slide }}
      slotProps={{ transition: { appear: true, easing: DRAWER_EASING } }}
    >
      {card}
    </PanelDrawer>
  )
}
