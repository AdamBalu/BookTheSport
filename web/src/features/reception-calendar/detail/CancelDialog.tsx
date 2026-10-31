import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useReceptionBookingsCancel } from 'src/api/endpoints/reception-bookings/reception-bookings'
import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { BookingLine, FeeRows, StrikeBox, WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { useFeeWrite } from 'src/components/booking-fees/useFeeWrite'
import { usePanelCopy } from 'src/components/booking-fees/usePanelCopy'
import { ToggleSwitch } from 'src/components/ToggleSwitch'

import { WaiveRow } from './BookingPanel.styles'

import type { ReceptionBookingDto } from 'src/api/model'

type CancelDialogProps = {
  open: boolean
  booking: ReceptionBookingDto
  // The panel is re-reading the booking: the shown fee and version are about to change.
  reading: boolean
  onChanged: () => void
  onClose: () => void
}

// G-R22: the fee before acting and what becomes of it; free under a closure or outside the hours; a centre admin can
// waive the fee, which drops the strike too; a cancel that would return money is refused here in v1.
export const CancelDialog = ({ open, booking, reading, onChanged, onClose }: CancelDialogProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const copy = usePanelCopy()
  const mutation = useReceptionBookingsCancel()
  const [waive, setWaive] = useState(false)
  const write = useFeeWrite({
    bookingId: booking.id,
    onChanged,
    onClose: () => {
      setWaive(false)
      onClose()
    },
  })
  const { cancel } = booking.actions
  const settled = booking.payment.settledMinor
  const waived = waive && cancel.waivable
  const refund = waived ? settled : cancel.refundMinor
  const locked = write.refused || (refund > 0 && !cancel.refundAllowed)
  return (
    <AppDialog
      open={open}
      onClose={write.close}
      title={t('receptionBooking.cancel.title')}
      onSubmit={(event) => {
        event.preventDefault()
        mutation.mutate(
          {
            bookingId: booking.id,
            data: {
              expectedFeeMinor: cancel.feeMinor,
              expectedVersion: booking.version,
              ...(waived && { waiveFee: true }),
            },
          },
          { onSuccess: write.onSuccess, onError: write.onError },
        )
      }}
      submitLabel={t('receptionBooking.cancel.title')}
      doneLabel={t('receptionBooking.cancel.done')}
      done={write.beat.done}
      submitting={mutation.isPending}
      submitDisabled={reading || locked}
      closeDisabled={mutation.isPending || write.beat.done}
      cancelLabel={t('receptionBooking.action.back')}
      width={mockupTokens.receptionCalendar.dialogWidth}
      danger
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
      {locked && <WarnNote>{t('receptionBooking.cancel.refundLocked', { amount: money(refund) })}</WarnNote>}
    </AppDialog>
  )
}
