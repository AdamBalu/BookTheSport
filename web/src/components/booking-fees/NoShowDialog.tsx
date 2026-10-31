import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useReceptionBookingsNoShow } from 'src/api/endpoints/reception-bookings/reception-bookings'
import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'

import { BookingLine, FeeRows, StrikeBox, WarnNote } from './FeeDialogParts'
import { useFeeWrite } from './useFeeWrite'
import { usePanelCopy } from './usePanelCopy'

import type { ReceptionBookingDto } from 'src/api/model'

type NoShowDialogProps = {
  open: boolean
  booking: ReceptionBookingDto
  // The panel is re-reading the booking: the shown fee and version are about to change.
  reading: boolean
  onChanged: () => void
  onClose: () => void
  // The no-show was written (the check-in screen's result reads the booking again).
  onWritten?: () => void
}

// G-R21: the fee before acting, what becomes of it, and the strike (it counts even at no fee, BKG-9).
export const NoShowDialog = ({ open, booking, reading, onChanged, onClose, onWritten }: NoShowDialogProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const copy = usePanelCopy()
  const mutation = useReceptionBookingsNoShow()
  const write = useFeeWrite({ bookingId: booking.id, onChanged, onClose, onWritten })
  const { noShow } = booking.actions
  const free = noShow.feeMinor === 0
  const settled = booking.payment.settledMinor
  const locked = write.refused || (noShow.refundMinor > 0 && !noShow.refundAllowed)
  return (
    <AppDialog
      open={open}
      onClose={write.close}
      title={t('receptionBooking.noShow.title')}
      onSubmit={(event) => {
        event.preventDefault()
        mutation.mutate(
          {
            bookingId: booking.id,
            data: { expectedFeeMinor: noShow.feeMinor, expectedVersion: booking.version },
          },
          { onSuccess: write.onSuccess, onError: write.onError },
        )
      }}
      submitLabel={t('receptionBooking.noShow.title')}
      doneLabel={t('receptionBooking.noShow.done')}
      done={write.beat.done}
      submitting={mutation.isPending}
      submitDisabled={reading || locked}
      closeDisabled={mutation.isPending || write.beat.done}
      cancelLabel={t('receptionBooking.action.back')}
      width={mockupTokens.receptionCalendar.dialogWidth}
    >
      <BookingLine booking={booking} />
      <FeeRows
        label={
          free
            ? t('receptionBooking.noShow.freeLabel')
            : t('receptionBooking.noShow.feeLabel', { fee: copy.noShowFee(booking) })
        }
        amount={money(noShow.feeMinor)}
        paid={settled > 0 ? money(settled) : null}
      />
      {write.changedFee !== null && (
        <WarnNote>{t('receptionBooking.panel.feeChanged', { amount: money(write.changedFee) })}</WarnNote>
      )}
      {noShow.debtMinor > 0 && (
        <Typography variant="caption" component="p">
          {t('receptionBooking.panel.becomesDebt', { amount: money(noShow.debtMinor) })}
        </Typography>
      )}
      {!free && noShow.debtMinor === 0 && settled > 0 && (
        <Typography variant="caption" component="p">
          {t('receptionBooking.noShow.fromPayment')}
        </Typography>
      )}
      <StrikeBox strike={noShow.strike} free={free} />
      {locked && (
        <WarnNote>{t('receptionBooking.noShow.refundLocked', { amount: money(noShow.refundMinor) })}</WarnNote>
      )}
    </AppDialog>
  )
}
