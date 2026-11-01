import { leftToPay } from 'src/components/booking-fees/benefitState'
import { ArrowRightIcon, CashIcon, CheckIcon } from 'src/components/icons/icons'

import type { TFunction } from 'i18next'
import type { ReceptionBookingDto } from 'src/api/model'
import type { usePanelCopy } from 'src/components/booking-fees/usePanelCopy'

type PanelCopy = ReturnType<typeof usePanelCopy>

// What the panel can do with what its actions open.
export type ActionHandlers = {
  checkIn: () => void
  takePayment: () => void
  undoCheckIn: () => void
  move: () => void
  noShow: () => void
  cancel: () => void
}

type ActionView = { label: string; caption: string | null; disabled: boolean }

export type BookingAction = {
  key: string
  variant: 'primary' | 'secondary' | 'list'
  icon?: typeof ArrowRightIcon
  danger?: boolean
  visible: (booking: ReceptionBookingDto) => boolean
  view: (booking: ReceptionBookingDto, copy: PanelCopy, t: TFunction) => ActionView
  onSelect: (handlers: ActionHandlers) => void
}

// A held, ended or imported booking has no actions (G-R19): only a confirmed one, and that one even after its end.
export const actionable = ({ actions: { move } }: ReceptionBookingDto) =>
  move.reason !== 'held' && move.reason !== 'not_active'

const checkedIn = ({ status }: ReceptionBookingDto) => status === 'checked_in'

// Anything this booking or its customer owes at the desk; a hold is paid through its own checkout (§2.5).
const owes = ({ status, origin, benefit, payment, customerDebtMinor }: ReceptionBookingDto) =>
  origin !== 'imported_history' &&
  status !== 'held' &&
  status !== 'expired' &&
  (leftToPay(status, benefit, payment.outstandingMinor) > 0 || customerDebtMinor > 0)

// §7.3: the panel's actions in order. Benefit-cards adds "Ověřit karty". A checked-in booking
// keeps its locked rows, each saying why (G-K14); a closed one can still be marked as a no-show (check-in §2.5).
export const bookingActions: readonly BookingAction[] = [
  {
    key: 'checkIn',
    variant: 'primary',
    icon: CheckIcon,
    visible: ({ actions: { checkIn } }) => checkIn.allowed || checkIn.reason === 'too_early',
    view: (booking, copy, t) => ({
      label: t('checkIn.title'),
      caption: copy.checkInCaption(booking),
      disabled: !booking.actions.checkIn.allowed,
    }),
    onSelect: (handlers) => {
      handlers.checkIn()
    },
  },
  {
    key: 'takePayment',
    variant: 'secondary',
    icon: CashIcon,
    visible: owes,
    view: (booking, copy) => ({ label: copy.takePaymentLabel(booking), caption: null, disabled: false }),
    onSelect: (handlers) => {
      handlers.takePayment()
    },
  },
  {
    key: 'move',
    variant: 'secondary',
    icon: ArrowRightIcon,
    visible: (booking) => actionable(booking) || checkedIn(booking),
    view: (booking, copy, t) => ({
      label: t('receptionBooking.panel.move'),
      caption: copy.moveCaption(booking),
      disabled: !booking.actions.move.allowed,
    }),
    onSelect: (handlers) => {
      handlers.move()
    },
  },
  {
    key: 'undoCheckIn',
    variant: 'list',
    visible: ({ actions: { undoCheckIn } }) => undoCheckIn.allowed,
    view: (booking, copy, t) => ({
      label: t('checkIn.undo.action'),
      caption: copy.checkedInCaption(booking),
      disabled: false,
    }),
    onSelect: (handlers) => {
      handlers.undoCheckIn()
    },
  },
  {
    key: 'noShow',
    variant: 'list',
    visible: (booking) => actionable(booking) || checkedIn(booking) || booking.actions.noShow.allowed,
    view: (booking, copy, t) => ({
      label: t('receptionBooking.noShow.title'),
      caption: copy.noShowCaption(booking),
      disabled: !booking.actions.noShow.allowed,
    }),
    onSelect: (handlers) => {
      handlers.noShow()
    },
  },
  {
    key: 'cancel',
    variant: 'list',
    danger: true,
    visible: (booking) => actionable(booking) || checkedIn(booking),
    view: (booking, copy, t) => ({
      label: t('receptionBooking.cancel.title'),
      caption: copy.cancelCaption(booking),
      disabled: !booking.actions.cancel.allowed,
    }),
    onSelect: (handlers) => {
      handlers.cancel()
    },
  },
]
