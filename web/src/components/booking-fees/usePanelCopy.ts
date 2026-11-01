import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { tierThreshold } from 'src/utils/bookingFormat'
import { formatLocalDate, formatMinute, wallClock } from 'src/utils/localTime'
import { formatPercent } from 'src/utils/percent'
import { shortStaffName } from 'src/utils/shortName'

import { leftToPay } from './benefitState'

import type { ReceptionBookingDto, StaffCancelPreviewDto } from 'src/api/model'

type Preview = { refundMinor: number; refundAllowed: boolean }

// A refund this viewer may not make: the row says so, its dialog says why (G-P3).
const refundLocked = (preview: Preview) => preview.refundMinor > 0 && !preview.refundAllowed

const DOT = ' · '
const CHECK_IN_OPENS_BEFORE_MS = 60 * 60 * 1000

// How the panel writes a booking's state and what its actions would cost. Every figure is the api's.
export const usePanelCopy = () => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone } = useCentre()

  const strike = ({ strike: preview }: { strike: ReceptionBookingDto['actions']['noShow']['strike'] }) =>
    preview.ruleOn && preview.adds
      ? t('receptionBooking.strike.count', { strikes: preview.strikesAfter, limit: preview.limitCount })
      : null

  const refundPart = (preview: Preview) =>
    refundLocked(preview) ? t('receptionBooking.panel.refundLocked', { amount: money(preview.refundMinor) }) : null

  const join = (parts: readonly (string | null)[]) => parts.filter((part) => part !== null).join(DOT)

  const tier = (minutes: number | null) => {
    if (minutes === null) return null
    const threshold = tierThreshold(minutes)
    return t('receptionBooking.cancel.tier', {
      ahead: t(`bookingRules.unit.${threshold.unit}`, { count: threshold.count }),
    })
  }

  return {
    noShowFee: ({ actions: { noShow } }: ReceptionBookingDto) =>
      noShow.feeKind === 'percent' ? formatPercent(noShow.feeValue, i18n.language) : money(noShow.feeValue),

    noShowCaption: (booking: ReceptionBookingDto) => {
      const { noShow } = booking.actions
      if (booking.status === 'checked_in') return t('receptionBooking.noShow.undoFirst')
      if (noShow.reason === 'not_started') return t('receptionBooking.noShow.notStarted')
      return join([
        noShow.feeMinor > 0
          ? t('receptionBooking.noShow.fee', {
              fee:
                noShow.feeKind === 'percent' ? formatPercent(noShow.feeValue, i18n.language) : money(noShow.feeValue),
            })
          : t('receptionBooking.panel.noFeeTitle'),
        noShow.debtMinor > 0 ? t('receptionBooking.panel.asDebt', { amount: money(noShow.debtMinor) }) : null,
        strike(noShow),
        refundPart(noShow),
      ])
    },

    cancelCaption: (booking: ReceptionBookingDto) => {
      const { cancel } = booking.actions
      if (cancel.reason === 'started' || booking.status === 'checked_in') return t('receptionBooking.cancel.started')
      if (cancel.free === 'closure') return t('receptionBooking.cancel.freeClosure')
      if (cancel.free === 'outside_hours') return t('receptionBooking.cancel.freeOutside')
      return join([
        cancel.feeMinor > 0 ? tier(cancel.tierBeforeStartMinutes) : null,
        cancel.feeMinor === 0 ? t('receptionBooking.panel.noFeeTitle') : null,
        cancel.debtMinor > 0
          ? t('receptionBooking.panel.asDebt', { amount: money(cancel.debtMinor) })
          : cancel.feeMinor > 0
            ? t('receptionBooking.panel.fee', { amount: money(cancel.feeMinor) })
            : null,
        refundPart(cancel),
      ])
    },

    // The fee row of the cancel dialog ("Méně než 12 h předem", "Bez poplatku").
    cancelFeeLabel: (cancel: StaffCancelPreviewDto) =>
      cancel.feeMinor > 0
        ? (tier(cancel.tierBeforeStartMinutes) ?? t('receptionBooking.cancel.feeLabel'))
        : t('receptionBooking.panel.noFeeTitle'),

    // Before the window opens (the api's 60 minutes): "Check-in začne 31. 10. v 17:00" (G-K14).
    checkInCaption: ({ actions: { checkIn }, startsAt }: ReceptionBookingDto) => {
      if (checkIn.reason !== 'too_early') return null
      const opens = wallClock(Date.parse(startsAt) - CHECK_IN_OPENS_BEFORE_MS, timezone)
      return t('checkIn.panel.opensAtDay', {
        date: formatLocalDate(opens.date, i18n.language),
        time: formatMinute(opens.minute),
      })
    },

    // "Odbaveno 18:27 · Petra K." from the history, newest first.
    checkedInCaption: ({ history }: ReceptionBookingDto) => {
      const entry = history.find((row) => row.toStatus === 'checked_in')
      if (!entry) return null
      const clock = wallClock(entry.at, timezone)
      return t('checkIn.line.checked', {
        when: formatMinute(clock.minute),
        who:
          entry.details.method === 'self_service'
            ? t('checkIn.line.self')
            : entry.actorName
              ? shortStaffName(entry.actorName)
              : t('checkIn.line.desk'),
      })
    },

    // A booking with nothing left to pay collects the customer's debt elsewhere, so the button says so and how much.
    takePaymentLabel: ({ status, benefit, payment, customerOtherDebtMinor }: ReceptionBookingDto) =>
      leftToPay(status, benefit, payment.outstandingMinor) === 0 && customerOtherDebtMinor > 0
        ? t('receptionBooking.panel.payDebt', { amount: money(customerOtherDebtMinor) })
        : t('takePayment.title'),

    moveCaption: ({ actions: { move } }: ReceptionBookingDto) =>
      move.reason === 'ended' ? t('receptionBooking.panel.moveEnded') : null,

    // The caption under the money: how it will be paid and what else the customer owes, or what the fee became.
    moneyCaption: (booking: ReceptionBookingDto) => {
      const hasFee = booking.lines.some((line) => line.kind === 'no_show_fee' || line.kind === 'cancellation_fee')
      if (hasFee) return booking.payment.outstandingMinor > 0 ? t('receptionBooking.panel.feeIsDebt') : null
      if (booking.status === 'cancelled') return null
      const outstanding = leftToPay(booking.status, booking.benefit, booking.payment.outstandingMinor)
      const way =
        outstanding > 0
          ? t(booking.payLater ? 'receptionBooking.panel.payLater' : 'receptionBooking.panel.payAtDesk')
          : null
      const debt =
        booking.customerOtherDebtMinor > 0
          ? t('receptionBooking.panel.otherDebt', { amount: money(booking.customerOtherDebtMinor) })
          : null
      return join([way, debt]) || null
    },
  }
}
