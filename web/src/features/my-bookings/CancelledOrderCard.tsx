import { useTranslation } from 'react-i18next'

import { ListSurface } from 'src/components/ListSurface.styles'
import { StatusBadge } from 'src/components/StatusBadge'

import { DetailRow, Label, PaymentBadges, Value } from './BookingDetailView.styles'
import { BookingPolicyNote } from './BookingPolicyNote'
import { cancelledFeeParts, debtBeyondFees, sharedWhen } from './myOrder.badges'
import { useBookingCopy } from './useBookingCopy'

import type { MyBookingDto } from 'src/api/model'

const usesByPass = (courts: readonly MyBookingDto[]) => {
  const uses = new Map<string, number>()
  for (const { passUse } of courts)
    if (passUse) uses.set(passUse.passName, (uses.get(passUse.passName) ?? 0) + passUse.uses)
  return [...uses]
}

// An order with every court cancelled (owner, 2026-11-03): what stands of it in one card, each fact once. The heading
// carries the courts and, when they share it, the time.
export const CancelledOrderCard = ({ courts }: { courts: readonly MyBookingDto[] }) => {
  const { t } = useTranslation()
  const copy = useBookingCopy()
  const { sameDay, sameTime } = sharedWhen(courts)
  const players = [
    ...new Set(courts.flatMap(({ participants }) => participants.map((p) => `${p.firstName} ${p.lastName}`))),
  ]
  const voucherMinor = courts.reduce((total, court) => total + court.voucherMinor, 0)
  const feeParts = cancelledFeeParts(courts)
  const owing = courts.find(({ fee }) => fee && fee.outstandingMinor > 0)
  const debtMinor = debtBeyondFees(courts)
  return (
    <>
      <ListSurface>
        {!sameTime &&
          courts.map(({ id, resource, date, startMinute, endMinute }) => (
            <DetailRow key={id}>
              <Label>{resource.name}</Label>
              <Value>{sameDay ? copy.window(startMinute, endMinute) : copy.when(date, startMinute, endMinute)}</Value>
            </DetailRow>
          ))}
        {players.length > 0 && (
          <DetailRow>
            <Label>{t('myBookings.detail.player')}</Label>
            <Value>{players.join(', ')}</Value>
          </DetailRow>
        )}
        {usesByPass(courts).map(([passName, uses]) => (
          <DetailRow key={passName}>
            <Label>{t('checkout.pass.title', { name: passName })}</Label>
            <StatusBadge tone="accent">{t('checkout.pass.usesCount', { count: uses })}</StatusBadge>
          </DetailRow>
        ))}
        {voucherMinor > 0 && (
          <DetailRow>
            <Label>{t('checkout.tender.voucher')}</Label>
            <Value>{copy.money(voucherMinor)}</Value>
          </DetailRow>
        )}
        {feeParts.length > 0 && (
          <DetailRow>
            <Label>{t('myBookings.detail.cancellationFee')}</Label>
            <PaymentBadges>
              {feeParts.map(({ tone, key, minor }) => (
                <StatusBadge key={key} tone={tone}>
                  {t(key, { price: copy.money(minor) })}
                </StatusBadge>
              ))}
            </PaymentBadges>
          </DetailRow>
        )}
        {debtMinor > 0 && (
          <DetailRow>
            <Label>{t('myBookings.detail.payment')}</Label>
            <StatusBadge tone="pending">{t('myBookings.badge.debt', { price: copy.money(debtMinor) })}</StatusBadge>
          </DetailRow>
        )}
      </ListSurface>
      {owing && <BookingPolicyNote booking={owing} />}
    </>
  )
}
