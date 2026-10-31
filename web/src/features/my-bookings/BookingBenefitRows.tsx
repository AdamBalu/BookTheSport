import { useTranslation } from 'react-i18next'

import { CheckIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'

import { DetailRow, Label, Value } from './BookingDetailView.styles'
import { benefitStage, statusBadge } from './myBookings.badges'
import { useBookingCopy } from './useBookingCopy'

import type { BookingBenefitDto, MyBookingDto } from 'src/api/model'

const CHECKED_IN = { tone: 'done', key: 'myBookings.badge.checkedIn' } as const

// G-B8: the use and what is left replace "Platba"; "Stav" says how the visit ended. A pending booking's remainder is
// the use's (its outstanding is still the full price, design §13.2), a visited one's is what the settlement left.
export const BookingBenefitRows = ({ booking, benefit }: { booking: MyBookingDto; benefit: BookingBenefitDto }) => {
  const { t } = useTranslation()
  const { money } = useBookingCopy()
  const stage = benefitStage(booking)
  const left = stage === 'pending' ? benefit.remainderMinor : booking.payment.outstandingMinor
  const state = booking.status === 'checked_in' ? CHECKED_IN : statusBadge(booking.status)
  return (
    <>
      {stage !== null && (
        <DetailRow>
          <Label>{benefit.providerName}</Label>
          <Value>
            {stage === 'pending'
              ? t('myBookings.detail.benefitPending', { count: benefit.cardsDeclared })
              : t('myBookings.detail.benefitUsed', { used: benefit.cardsUsed, count: benefit.cardsDeclared })}
          </Value>
        </DetailRow>
      )}
      {stage !== null && left > 0 && (
        <DetailRow>
          <Label>{t('myBookings.detail.remainder')}</Label>
          <StatusBadge tone="pending">{money(left)}</StatusBadge>
        </DetailRow>
      )}
      {stage !== 'pending' && state && (
        <DetailRow>
          <Label>{t('myBookings.detail.state')}</Label>
          <StatusBadge tone={state.tone}>
            {state.tone === 'done' && <CheckIcon />}
            {t(state.key)}
          </StatusBadge>
        </DetailRow>
      )}
    </>
  )
}
