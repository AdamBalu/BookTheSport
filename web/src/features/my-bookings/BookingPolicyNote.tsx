import { useTranslation } from 'react-i18next'

import { InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'

import { PolicyNote } from './BookingDetailView.styles'
import { useBookingCopy } from './useBookingCopy'

import type { MyBookingDto } from 'src/api/model'

// The line under the details: the fee tier now (G23), why it cannot be cancelled online (G24), the debt a fee left
// or a hold that ran out (G25).
export const BookingPolicyNote = ({ booking }: { booking: MyBookingDto }) => {
  const { t } = useTranslation()
  const copy = useBookingCopy()
  const preview = booking.cancellation
  const note = (text: string) => (
    <PolicyNote tone="muted">
      <InfoIcon />
      <span>{text}</span>
    </PolicyNote>
  )
  const notice = (text: string) => (
    <Notice tone="accent">
      <InfoIcon />
      <span>{text}</span>
    </Notice>
  )

  if (preview?.reason === 'started') return notice(t('myBookings.detail.started'))
  if (preview?.reason === 'refund_unavailable') return notice(t('myBookings.detail.paidAtDesk'))
  if (preview?.allowed) {
    if (preview.freeUntil === null) return note(t('myBookings.detail.freeAlways'))
    const until = copy.instant(preview.freeUntil)
    const tier = preview.tiers.find((candidate) => candidate.current)
    if (preview.feeMinor > 0 && tier)
      return note(t('myBookings.detail.feeNow', { fee: copy.fee(tier.feeKind, tier.feeValue), until }))
    return note(t('myBookings.detail.freeNow', { until }))
  }
  if (booking.fee && booking.fee.outstandingMinor > 0) return note(t('myBookings.detail.debt'))
  if (booking.status === 'expired') return note(t('myBookings.detail.expired'))
  return null
}
