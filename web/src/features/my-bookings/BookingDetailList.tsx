import { Trans, useTranslation } from 'react-i18next'

import { ChevronRightIcon } from 'src/components/icons/icons'
import { ListRowLink, ListSurface } from 'src/components/ListSurface.styles'
import { StatusBadge } from 'src/components/StatusBadge'

import { BookingBenefitRows } from './BookingBenefitRows'
import { DetailRow, Label, Together, Value } from './BookingDetailView.styles'
import { BookingPaymentBadges } from './BookingPaymentBadges'
import { debtOf, isActive } from './myBookings.badges'
import { myBookingPath } from './myBookings.queries'
import { useBookingCopy } from './useBookingCopy'

import type { BookingFeeDto, MyBookingDto } from 'src/api/model'

const FEE_LABEL: Partial<Record<MyBookingDto['status'], string>> = {
  cancelled: 'myBookings.detail.cancellationFee',
  no_show: 'myBookings.detail.noShowFee',
}

// What stands of a fee: what is owed; else what was written off, which was never paid; else that it is paid.
const FeeBadge = ({ fee }: { fee: BookingFeeDto }) => {
  const { t } = useTranslation()
  const { money } = useBookingCopy()
  if (fee.outstandingMinor > 0)
    return (
      <StatusBadge tone="pending">{t('myBookings.badge.debt', { price: money(fee.outstandingMinor) })}</StatusBadge>
    )
  if (fee.waivedMinor > 0)
    return <StatusBadge tone="neutral">{t('myBookings.detail.waived', { price: money(fee.waivedMinor) })}</StatusBadge>
  return <StatusBadge tone="accent">{t('myBookings.detail.paid', { price: money(fee.amountMinor) })}</StatusBadge>
}

// Mockup .list: Hráč, Doplňky and Platba of an active booking; the player, the payment and the fee of a past one
// (G25); "Rezervováno spolu s …" per other court of the order (G43), unless they are on the page already. With cards (G-B8) their rows replace "Platba",
// and "Doplňky" shows only when there are any. `online`: what is due can be paid here, so it isn't "Na recepci" (G-P6).
// A pass and a voucher are lines of their own (G-V11), and "Platba" stays only for what else was paid or is due.
type BookingDetailListProps = { booking: MyBookingDto; online: boolean; together?: boolean }

export const BookingDetailList = ({ booking, online, together = true }: BookingDetailListProps) => {
  const { t } = useTranslation()
  const { money } = useBookingCopy()
  const active = isActive(booking.status)
  const paysBooking = booking.status !== 'cancelled' && booking.status !== 'expired'
  const addOns = booking.lines
    .filter((line) => line.kind === 'add_on')
    .map((line) => t('myBookings.detail.addOn', { name: line.label ?? '', count: line.quantity }))
  const { fee, benefit, passUse, voucherMinor, creditMinor, gatewayMinor, payment } = booking
  const tendered = passUse !== null || voucherMinor > 0
  const otherMoney =
    creditMinor > 0 ||
    gatewayMinor > 0 ||
    payment.outstandingMinor > 0 ||
    payment.settledMinor - voucherMinor - (passUse?.coveredMinor ?? 0) > 0
  const feeLabel = FEE_LABEL[booking.status]
  const feeRow = feeLabel !== undefined && fee !== null && fee.amountMinor > 0
  // What is owed beyond the fee row below is "Platba"'s to name, a debt on a booking that is plainly cancelled too.
  const debtMinor = debtOf(booking) - (feeRow ? fee.outstandingMinor : 0)
  // A no-show's outstanding is its fee, the row below: "Platba" is left with what was paid, if anything.
  const onlyItsFee = booking.status === 'no_show' && payment.settledMinor === 0 && debtMinor === 0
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
      {passUse && (
        <DetailRow>
          <Label>{t('checkout.pass.title', { name: passUse.passName })}</Label>
          <StatusBadge tone="accent">{t('checkout.pass.usesCount', { count: passUse.uses })}</StatusBadge>
        </DetailRow>
      )}
      {voucherMinor > 0 && (
        <DetailRow>
          <Label>{t('checkout.tender.voucher')}</Label>
          <Value>{money(voucherMinor)}</Value>
        </DetailRow>
      )}
      {(debtMinor > 0 || (paysBooking && !benefit && !onlyItsFee && (!tendered || otherMoney))) && (
        <DetailRow>
          <Label>{t('myBookings.detail.payment')}</Label>
          <BookingPaymentBadges booking={booking} online={online} debtMinor={debtMinor} />
        </DetailRow>
      )}
      {feeRow && (
        <DetailRow>
          <Label>{t(feeLabel)}</Label>
          <FeeBadge fee={fee} />
        </DetailRow>
      )}
      {(active && together ? booking.siblings : []).map((sibling) => (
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
