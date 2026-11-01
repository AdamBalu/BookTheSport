import { useEffect, useEffectEvent, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { useReceptionBookingsSummary } from 'src/api/endpoints/reception-bookings/reception-bookings'
import { mockupTokens } from 'src/app/tokens'
import { SecondaryButton } from 'src/components/AppDialog.styles'
import { Button } from 'src/components/Button'
import { CheckIcon } from 'src/components/icons/icons'

import { useCheckInDialogStore } from '../detail/checkInDialog.store'
import { BookingHoverBody } from './BookingHoverBody'
import { Actions, Card, CardPopper } from './BookingHoverCard.styles'
import { SUMMARY_FRESH } from './summaryFreshness'

import type { CalendarBookingDto } from 'src/api/model'

type BookingHoverCardProps = {
  booking: CalendarBookingDto
  resourceName: string
  anchor: HTMLElement
  // The closure or outside-hours line the grid knows from the day (G-R4), else null.
  flag: string | null
  // The pointer rested here, so the card reads the summary; the read is the logged view (`hover_view`).
  read?: boolean
  switching?: boolean
  leaving?: boolean
  onOpen: () => void
  onEnter: () => void
  onLeave: () => void
  onDismiss: () => void
}

const { receptionCalendar: cal } = mockupTokens
const POPPER_MODIFIERS = [{ name: 'offset', options: { offset: [0, cal.hoverOffset] } }]

// The hover card of a block (CAL-2, G-R11, D1): who, groups valid on the day, debt and standing, the booking and its
// money, the two newest notes, "Otevřít". What the summary brings is usually already cached (`useIdleSummaries`); a
// summary not yet viewed is shown at once and read again in the background, which logs the view (§2.8).
export const BookingHoverCard = ({
  booking,
  resourceName,
  anchor,
  flag,
  read = true,
  switching = false,
  leaving = false,
  onOpen,
  onEnter,
  onLeave,
  onDismiss,
}: BookingHoverCardProps) => {
  const { t } = useTranslation()
  const summary = useReceptionBookingsSummary(booking.id, {
    query: { enabled: read, staleTime: SUMMARY_FRESH, refetchOnWindowFocus: false },
  })
  const openCheckIn = useCheckInDialogStore((state) => state.open)
  const dismiss = useEffectEvent(onDismiss)
  const card = useRef<HTMLDivElement>(null)
  const popper = useRef<{ update: () => unknown } | null>(null)
  // Esc closes the card wherever the focus is (a pointer's hover leaves it on the page).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])
  // A card growing near the window's edge stays inside it: Popper does not watch its own size.
  useEffect(() => {
    if (!card.current) return
    const observer = new ResizeObserver(() => {
      popper.current?.update()
    })
    observer.observe(card.current)
    return () => {
      observer.disconnect()
    }
  }, [])
  return (
    <CardPopper
      open
      anchorEl={anchor}
      placement="right-start"
      modifiers={POPPER_MODIFIERS}
      popperRef={(instance) => {
        popper.current = instance
      }}
      data-switching={switching}
      data-leaving={leaving}
    >
      <Card
        ref={card}
        role="dialog"
        aria-label={t('receptionCalendar.hover.label')}
        onPointerEnter={onEnter}
        onPointerLeave={onLeave}
      >
        <BookingHoverBody
          key={booking.id}
          booking={booking}
          resourceName={resourceName}
          summary={summary.data}
          failed={summary.isError}
          flag={flag}
        />
        <Actions>
          <SecondaryButton size="small" fullWidth onClick={onOpen}>
            {t('receptionCalendar.hover.open')}
          </SecondaryButton>
          {summary.data?.checkIn.allowed && (
            <Button
              size="small"
              fullWidth
              startIcon={<CheckIcon />}
              onClick={() => {
                onDismiss()
                openCheckIn(booking.id)
              }}
            >
              {t('checkIn.title')}
            </Button>
          )}
        </Actions>
      </Card>
    </CardPopper>
  )
}
