import { useTranslation } from 'react-i18next'

import { AlertIcon, CheckIcon } from 'src/components/icons/icons'
import { formatWindow } from 'src/utils/bookingFormat'

import type { BlockDragHandlers } from '../move/useBlockDrag'
import type { CSSProperties, FocusEvent, KeyboardEvent, PointerEvent } from 'react'
import type { CalendarBookingDto } from 'src/api/model'

type BookingBlockProps = {
  booking: CalendarBookingDto
  place: string
  past: boolean
  // The unpaid mark: the centre currency's sign.
  currencySign: string
  className: string
  style: CSSProperties
  tabIndex: number
  navKey: string
  drag: BlockDragHandlers
  onOpen: () => void
  onHoverStart: (anchor: HTMLElement) => void
  onHoverEnd: () => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}

const held = (booking: CalendarBookingDto) => booking.status === 'held'
const flagged = (booking: CalendarBookingDto) =>
  booking.attention === 'closure' || booking.attention === 'outside_hours'

const faded = (booking: CalendarBookingDto, past: boolean) =>
  booking.origin === 'imported_history' || (past && booking.benefitMark === null)

// The class of a block: what reception must act on gets the colour (CAL-7); held and flagged blocks their ring.
const toneOf = (booking: CalendarBookingDto) => {
  if (held(booking)) return 'held'
  if (booking.attention === 'no_show') return 'noshow'
  if (flagged(booking)) return 'flag'
  if (booking.attention === 'verify_benefit') return 'benefit'
  if (booking.attention === 'unpaid') return 'unpaid'
  return 'paid'
}

// The state a block's colour and mark stand for, said in its name for a screen reader.
const stateKey = (booking: CalendarBookingDto) => {
  if (held(booking)) return 'held'
  if (booking.attention) return booking.attention
  if (booking.checkedIn) return 'checkedIn'
  return booking.payment.state === 'paid' ? 'paid' : 'unpaid'
}

// Mockup .bk: the customer's name and the mark reception acts on (the currency's sign, the provider's mark, ✕, the
// warning); a check for who came. Cards still waiting keep a past block unfaded: it still needs the desk (G-B13). Held
// online blocks dashed with "Rezervuje online" (G-R3), another activity's block with its name (G-R5). Time and money
// are in the hover card (D9: the drawn grid shows names only).
export const BookingBlock = ({
  booking,
  place,
  past,
  currencySign,
  className,
  style,
  tabIndex,
  navKey,
  drag,
  onOpen,
  onHoverStart,
  onHoverEnd,
  onKeyDown,
}: BookingBlockProps) => {
  const { t } = useTranslation()
  const sub = held(booking) ? t('receptionCalendar.block.held') : booking.activityName
  // A finger has no hover, and a held button is a press or a drag, not a rest.
  const startHover = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'touch' && event.buttons === 0) onHoverStart(event.currentTarget)
  }
  // Only keyboard focus: the focus a press gives must not open a card under the press.
  const startFocus = (event: FocusEvent<HTMLElement>) => {
    if (event.currentTarget.matches(':focus-visible')) onHoverStart(event.currentTarget)
  }
  return (
    <button
      type="button"
      className={`bk ${toneOf(booking)}${faded(booking, past) ? ' past' : ''} ${className}`}
      style={style}
      tabIndex={tabIndex}
      data-nav={navKey}
      aria-label={t('receptionCalendar.block.label', {
        name: booking.customerName,
        window: formatWindow(booking.startMinute, booking.endMinute),
        place,
        state: t(`receptionCalendar.block.state.${stateKey(booking)}`),
      })}
      onClick={onOpen}
      onPointerEnter={startHover}
      onPointerLeave={onHoverEnd}
      onFocus={startFocus}
      onBlur={onHoverEnd}
      onKeyDown={onKeyDown}
      {...drag}
    >
      <span className="nm" aria-hidden>
        <span>{booking.customerName}</span>
        {booking.attention === 'unpaid' && !held(booking) && <span className="mk kc">{currencySign}</span>}
        {booking.benefitMark !== null && <span className="mk ms">{booking.benefitMark}</span>}
        {booking.attention === 'no_show' && <span className="mk ns">{t('receptionCalendar.mark.noShow')}</span>}
        {flagged(booking) && (
          <span className="mk fl">
            <AlertIcon fontSize="inherit" />
          </span>
        )}
        {booking.checkedIn && (
          <span className="mk ok">
            <CheckIcon fontSize="inherit" />
          </span>
        )}
      </span>
      {sub && (
        <span className="sub" aria-hidden>
          {sub}
        </span>
      )}
    </button>
  )
}
