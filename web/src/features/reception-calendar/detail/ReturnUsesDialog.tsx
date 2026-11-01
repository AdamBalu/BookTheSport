import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useReceptionBookingsReturnPass } from 'src/api/endpoints/reception-bookings/reception-bookings'
import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { BookingLine } from 'src/components/booking-fees/FeeDialogParts'
import { MoneyLine } from 'src/components/booking-fees/FeeDialogParts.styles'
import { usePanelRefresh } from 'src/components/booking-fees/usePanelRefresh'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { errorMessageKey } from 'src/utils/apiError'

import type { ReceptionBookingDto } from 'src/api/model'

type ReturnUsesDialogProps = { open: boolean; booking: ReceptionBookingDto; onClose: () => void }

// G-V11: asks once; the booking stays and the panel then reads what became payable.
export const ReturnUsesDialog = ({ open, booking, onClose }: ReturnUsesDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { written, reload } = usePanelRefresh()
  const mutation = useReceptionBookingsReturnPass()
  const beat = useConfirmBeat()
  const money = useMoney()
  const uses = booking.passUse?.uses ?? 0
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('holdings.returnUses.title')}
      onSubmit={(event) => {
        event.preventDefault()
        mutation.mutate(
          { bookingId: booking.id },
          {
            onSuccess: (answer) => {
              beat.play(() => {
                written(answer)
                onClose()
              })
            },
            onError: (error) => {
              enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
              reload(booking.id)
              onClose()
            },
          },
        )
      }}
      submitLabel={t('holdings.returnUses.title')}
      doneLabel={t('holdings.returnUses.done')}
      done={beat.done}
      submitting={mutation.isPending}
      closeDisabled={mutation.isPending || beat.done}
      cancelLabel={t('receptionBooking.action.back')}
      width={mockupTokens.receptionCalendar.dialogWidth}
      sheetOnPhone
    >
      <BookingLine booking={booking} />
      <Typography variant="body1">{t('holdings.usesReturned', { count: uses })}</Typography>
      <MoneyLine>
        <span className="muted">{t('holdings.leftToPay')}</span>
        <span className="tnum">{money(booking.payment.outstandingMinor + (booking.passUse?.coveredMinor ?? 0))}</span>
      </MoneyLine>
    </AppDialog>
  )
}
