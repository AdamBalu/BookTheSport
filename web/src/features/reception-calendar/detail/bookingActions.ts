import { ArrowRightIcon } from 'src/components/icons/icons'

import { refundLocked, type usePanelCopy } from './usePanelCopy'

import type { TFunction } from 'i18next'
import type { ReceptionBookingDto } from 'src/api/model'

type PanelCopy = ReturnType<typeof usePanelCopy>

// What the panel can do with what its actions open.
export type ActionHandlers = { move: () => void; noShow: () => void; cancel: () => void }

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

// §7.3: the panel's actions in order. This card ships these three (D2); check-in adds "Check-in" (the filled button),
// payments "Přijmout platbu", benefit-cards "Ověřit karty".
export const bookingActions: readonly BookingAction[] = [
  {
    key: 'move',
    variant: 'secondary',
    icon: ArrowRightIcon,
    visible: actionable,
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
    key: 'noShow',
    variant: 'list',
    visible: actionable,
    view: (booking, copy, t) => ({
      label: t('receptionBooking.noShow.title'),
      caption: copy.noShowCaption(booking),
      disabled: !booking.actions.noShow.allowed || refundLocked(booking.actions.noShow),
    }),
    onSelect: (handlers) => {
      handlers.noShow()
    },
  },
  {
    key: 'cancel',
    variant: 'list',
    danger: true,
    visible: actionable,
    view: (booking, copy, t) => ({
      label: t('receptionBooking.cancel.title'),
      caption: copy.cancelCaption(booking),
      disabled: !booking.actions.cancel.allowed || refundLocked(booking.actions.cancel),
    }),
    onSelect: (handlers) => {
      handlers.cancel()
    },
  },
]
