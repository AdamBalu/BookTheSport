import { Trans, useTranslation } from 'react-i18next'

import { ChevronRightIcon } from 'src/components/icons/icons'
import { ListRowLink, ListSurface } from 'src/components/ListSurface.styles'
import { StatusBadge } from 'src/components/StatusBadge'

import { BookingBenefitRows } from './BookingBenefitRows'
import { DetailRow, Label, Together, Value } from './BookingDetailView.styles'
import { isActive } from './myBookings.badges'
import { myBookingPath } from './myBookings.queries'
import { useBookingCopy } from './useBookingCopy'

import type { MyBookingDto } from 'src/api/model'

const FEE_LABEL: Partial<Record<MyBookingDto['status'], string>> = {
  cancelled: 'myBookings.detail.cancellationFee',
  no_show: 'myBookings.detail.noShowFee',
}

// Mockup .list: Hráč, Doplňky and Platba of an active booking; the player, the payment and the fee of a past one
// (G25); "Rezervováno spolu s …" per other court of the order (G43). With cards (G-B8) their rows replace "Platba",
// and "Doplňky" shows only when there are any. `online`: what is due can be paid here, so it isn't "Na recepci" (G-P6).
export const BookingDetailList = ({ booking, online }: { booking: MyBookingDto; online: boolean }) => {
  const { t } = useTranslation()
  const { money } = useBookingCopy()
  const active = isActive(booking.status)
  const paysBooking = booking.status !== 'cancelled' && booking.status !== 'expired'
  const addOns = booking.lines
    .filter((line) => line.kind === 'add_on')
    .map((line) => t('myBookings.detail.addOn', { name: line.label ?? '', count: line.quantity }))
  const { payment, fee, benefit } = booking
  const feeLabel = FEE_LABEL[booking.status]
  return (
    <ListSurface>
      <DetailRow>
        <Label>{t('myBookings.detail.player')}</Label>
        <Value>{booking.participants.map((person) => `${person.firstName} ${person.lastName}`).join(', ')}</Value>
      </DetailRow>
      {active && (!benefit || addOns.length > 0) && (
        <DetailRow>
          <Label>{t('myBookings.detail.addOns')}</Label>
          <Value>{addOns.length > 0 ? addOns.join(', ') : t('myBookings.detail.noAddOns')}</Value>
        </DetailRow>
      )}
      {benefit && <BookingBenefitRows booking={booking} benefit={benefit} />}
      {paysBooking && !benefit && (
        <DetailRow>
          <Label>{t('myBookings.detail.payment')}</Label>
          {payment.state === 'paid' ? (
            <StatusBadge tone="accent">{t('myBookings.detail.paid', { price: money(booking.totalMinor) })}</StatusBadge>
          ) : (
            <StatusBadge tone="pending">
              {t(online ? 'myBookings.badge.unpaid' : 'myBookings.detail.payAtDesk', {
                price: money(payment.outstandingMinor),
              })}
            </StatusBadge>
          )}
        </DetailRow>
      )}
      {feeLabel && fee && fee.amountMinor > 0 && (
        <DetailRow>
          <Label>{t(feeLabel)}</Label>
          {fee.outstandingMinor > 0 ? (
            <StatusBadge tone="pending">
              {t('myBookings.badge.debt', { price: money(fee.outstandingMinor) })}
            </StatusBadge>
          ) : (
            <StatusBadge tone="accent">{t('myBookings.detail.paid', { price: money(fee.amountMinor) })}</StatusBadge>
          )}
        </DetailRow>
      )}
      {(active ? booking.siblings : []).map((sibling) => (
        <ListRowLink key={sibling.id} to={myBookingPath(sibling.id)}>
          <Together>
            <Trans
              i18nKey="myBookings.detail.together"
              values={{ resource: sibling.resourceName }}
              components={{ b: <b /> }}
            />
          </Together>
          <ChevronRightIcon />
        </ListRowLink>
      ))}
    </ListSurface>
  )
}
