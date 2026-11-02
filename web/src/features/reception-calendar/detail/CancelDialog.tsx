import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useReceptionBookingsCancel } from 'src/api/endpoints/reception-bookings/reception-bookings'
import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { BookingLine, FeeRows, PassUsesLine, StrikeBox, WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { useFeeWrite } from 'src/components/booking-fees/useFeeWrite'
import { usePanelCopy } from 'src/components/booking-fees/usePanelCopy'
import { RefundFields } from 'src/components/payment/RefundFields'
import { useRefundChoice } from 'src/components/payment/useRefundChoice'
import { ToggleSwitch } from 'src/components/ToggleSwitch'

import { WaiveRow } from './BookingPanel.styles'

import type { ReceptionBookingDto, RefundChoiceDto } from 'src/api/model'

type CancelDialogProps = {
  open: boolean
  booking: ReceptionBookingDto
  // The panel is re-reading the booking: the shown fee and version are about to change.
  reading: boolean
  onChanged: () => void
  onClose: () => void
}

// G-R22, G-P3, G-M6: the fee before acting and what becomes of it; free under a closure or outside the hours; a centre
// admin can waive the fee, which drops the strike too; money going back asks where and why, or is refused without
// permission.
export const CancelDialog = ({ open, booking, reading, onChanged, onClose }: CancelDialogProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const copy = usePanelCopy()
  const mutation = useReceptionBookingsCancel()
  const [waive, setWaive] = useState(false)
  const { cancel } = booking.actions
  const choice = useRefundChoice({
    target: cancel.refundTarget,
    creditAllowed: cancel.refundCreditAllowed,
    closure: cancel.free !== null,
  })
  const write = useFeeWrite({
    bookingId: booking.id,
    onChanged,
    onClose: () => {
      setWaive(false)
      choice.reset()
      onClose()
    },
  })
  const settled = booking.payment.settledMinor - (booking.passUse?.coveredMinor ?? 0)
  const waived = waive && cancel.waivable
  const refund = waived ? cancel.refundIfWaivedMinor : cancel.refundMinor
  const split = waived ? cancel.refundSplitIfWaived : cancel.refundSplit
  const locked = write.refused !== null || (refund > 0 && !cancel.refundAllowed)
  const send = (refundChoice?: RefundChoiceDto) => {
    mutation.mutate(
      {
        bookingId: booking.id,
        data: {
          expectedFeeMinor: cancel.feeMinor,
          expectedVersion: booking.version,
          ...(waived && { waiveFee: true }),
          ...(refundChoice && { refund: refundChoice }),
        },
      },
      { onSuccess: write.onSuccess, onError: write.onError },
    )
  }
  return (
    <AppDialog
      open={open}
      onClose={write.close}
      title={t('receptionBooking.cancel.title')}
      onSubmit={(event) => {
        event.preventDefault()
        if (refund > 0) choice.confirm(send)
        else send()
      }}
      submitLabel={t('receptionBooking.cancel.title')}
      doneLabel={t('receptionBooking.cancel.done')}
      done={write.beat.done}
      submitting={mutation.isPending}
      submitDisabled={reading}
      noSubmit={locked}
      closeDisabled={mutation.isPending || write.beat.done}
      cancelLabel={t('receptionBooking.action.back')}
      width={mockupTokens.receptionCalendar.dialogWidth}
      danger
      sheetOnPhone
    >
      <BookingLine booking={booking} />
      <FeeRows
        label={copy.cancelFeeLabel(cancel)}
        amount={
          waived ? (
            <>
              <s>{money(cancel.feeMinor)}</s> {money(0)}
            </>
          ) : (
            money(cancel.feeMinor)
          )
        }
        paid={settled > 0 ? money(settled) : null}
      />
      <PassUsesLine
        returned={waived ? cancel.passUsesReturnedIfWaived : cancel.passUsesReturned}
        kept={
          waived ? cancel.passUsesReturned + cancel.passUsesKept - cancel.passUsesReturnedIfWaived : cancel.passUsesKept
        }
      />
      {write.changedFee !== null && (
        <WarnNote>{t('receptionBooking.panel.feeChanged', { amount: money(write.changedFee) })}</WarnNote>
      )}
      {cancel.free === 'closure' && (
        <Typography variant="caption" component="p">
          {t('receptionBooking.cancel.closureCaption', { reason: booking.flags.closure?.reason ?? '' })}
        </Typography>
      )}
      {cancel.free === 'outside_hours' && (
        <Typography variant="caption" component="p">
          {t('receptionBooking.cancel.outsideCaption')}
        </Typography>
      )}
      {!waived && cancel.debtMinor > 0 && (
        <Typography variant="caption" component="p">
          {t('receptionBooking.panel.becomesDebt', { amount: money(cancel.debtMinor) })}
        </Typography>
      )}
      {!waived && <StrikeBox strike={cancel.strike} free={false} />}
      {cancel.waivable && (
        <WaiveRow>
          <div>
            <Typography variant="subtitle1">{t('receptionBooking.cancel.waive')}</Typography>
            <Typography variant="caption" component="p">
              {t('receptionBooking.cancel.waiveCaption')}
            </Typography>
          </div>
          <ToggleSwitch
            checked={waive}
            onChange={(event) => {
              setWaive(event.target.checked)
            }}
            slotProps={{ input: { 'aria-label': t('receptionBooking.cancel.waive') } }}
          />
        </WaiveRow>
      )}
      {locked ? (
        <WarnNote>
          {t(
            write.refused === 'unavailable'
              ? 'receptionBooking.refundUnavailable'
              : 'receptionBooking.cancel.refundLocked',
            {
              amount: money(refund),
            },
          )}
        </WarnNote>
      ) : (
        refund > 0 && (
          <RefundFields
            amountMinor={refund}
            split={split}
            creditAllowed={cancel.refundCreditAllowed}
            choice={choice}
            {...(split.importedMinor > 0 && {
              note: t('refundFields.fromOldSystem', { amount: money(split.importedMinor) }),
            })}
          />
        )
      )}
    </AppDialog>
  )
}
