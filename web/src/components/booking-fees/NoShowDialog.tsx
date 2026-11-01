import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useReceptionBookingsNoShow } from 'src/api/endpoints/reception-bookings/reception-bookings'
import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { RefundFields } from 'src/components/payment/RefundFields'
import { useRefundChoice } from 'src/components/payment/useRefundChoice'

import { BookingLine, FeeRows, PassUsesLine, StrikeBox, WarnNote } from './FeeDialogParts'
import { useFeeWrite } from './useFeeWrite'
import { usePanelCopy } from './usePanelCopy'

import type { ReceptionBookingDto, RefundChoiceDto } from 'src/api/model'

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
  const { noShow } = booking.actions
  const choice = useRefundChoice({
    target: noShow.refundTarget,
    creditAllowed: noShow.refundCreditAllowed,
    closure: false,
  })
  const write = useFeeWrite({
    bookingId: booking.id,
    onChanged,
    onClose: () => {
      choice.reset()
      onClose()
    },
    onWritten,
  })
  const free = noShow.feeMinor === 0
  const settled = booking.payment.settledMinor
  const refunds = noShow.refundMinor > 0
  const locked = write.refused !== null || (refunds && !noShow.refundAllowed)
  const send = (refund?: RefundChoiceDto) => {
    mutation.mutate(
      {
        bookingId: booking.id,
        data: { expectedFeeMinor: noShow.feeMinor, expectedVersion: booking.version, ...(refund && { refund }) },
      },
      { onSuccess: write.onSuccess, onError: write.onError },
    )
  }
  return (
    <AppDialog
      open={open}
      onClose={write.close}
      title={t('receptionBooking.noShow.title')}
      onSubmit={(event) => {
        event.preventDefault()
        if (refunds) choice.confirm(send)
        else send()
      }}
      submitLabel={t('receptionBooking.noShow.title')}
      doneLabel={t('receptionBooking.noShow.done')}
      done={write.beat.done}
      submitting={mutation.isPending}
      submitDisabled={reading}
      noSubmit={locked}
      closeDisabled={mutation.isPending || write.beat.done}
      cancelLabel={t('receptionBooking.action.back')}
      width={mockupTokens.receptionCalendar.dialogWidth}
      danger={refunds}
      sheetOnPhone
    >
      <BookingLine booking={booking} />
      <FeeRows
        label={
          free
            ? t('receptionBooking.noShow.freeLabel')
            : t('receptionBooking.noShow.feeLabel', { fee: copy.noShowFee(booking) })
        }
        amount={money(noShow.feeMinor)}
        paid={settled > 0 && booking.passUse === null ? money(settled) : null}
      />
      <PassUsesLine returned={noShow.passUsesReturned} kept={noShow.passUsesKept} />
      {write.changedFee !== null && (
        <WarnNote>{t('receptionBooking.panel.feeChanged', { amount: money(write.changedFee) })}</WarnNote>
      )}
      {noShow.debtMinor > 0 && (
        <Typography variant="caption" component="p">
          {t('receptionBooking.panel.becomesDebt', { amount: money(noShow.debtMinor) })}
        </Typography>
      )}
      {!free && noShow.debtMinor === 0 && settled > 0 && booking.passUse === null && (
        <Typography variant="caption" component="p">
          {t('receptionBooking.noShow.fromPayment')}
        </Typography>
      )}
      <StrikeBox strike={noShow.strike} free={free} />
      {locked ? (
        <WarnNote>
          {t(
            write.refused === 'unavailable'
              ? 'receptionBooking.refundUnavailable'
              : 'receptionBooking.noShow.refundLocked',
            {
              amount: money(noShow.refundMinor),
            },
          )}
        </WarnNote>
      ) : (
        refunds && (
          <RefundFields
            amountMinor={noShow.refundMinor}
            split={noShow.refundSplit}
            creditAllowed={noShow.refundCreditAllowed}
            choice={choice}
          />
        )
      )}
    </AppDialog>
  )
}
