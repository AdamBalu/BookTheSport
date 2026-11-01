import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, Fade, Modal, Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { CheckIcon, InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { Grabber, Sheet } from 'src/components/surface/ResponsiveSurface.styles'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { useSurfaceDurations } from 'src/components/surface/useSurfaceDurations'
import { DialogBody, DialogHeading } from 'src/components/TermsDialog.styles'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { formatBookingWhen } from 'src/utils/bookingFormat'

import { CancelFeeCard } from './CancelFeeCard'
import { Actions, ConfirmButton } from './CancelSheet.styles'
import { CancelTiers } from './CancelTiers'
import { useCancelBooking } from './useCancelBooking'

import type { MyBookingDto } from 'src/api/model'

type CancelSheetProps = {
  booking: MyBookingDto
  // When the api answered `booking` (the fee and "Rušíte … předem" are as of then).
  readAt: number
  // The booking is being re-read (on open, after FEE_CHANGED): the shown fee may be stale, so it cannot be confirmed.
  refreshing: boolean
  open: boolean
  onClose: () => void
  // After a cancellation, once the sheet has faded out: where focus goes instead of the removed cancel button.
  onCancelled: () => void
}

const REASON_KEY = {
  started: 'myBookings.detail.started',
  refund_unavailable: 'myBookings.detail.paidAtDesk',
  not_active: 'errors.CANCELLATION_NOT_ALLOWED',
} as const

// screen-booking-detail's cancel sheet (phone) / dialog (desktop): the fee now, the debt or the courts that stay, the
// tiers, "Ponechat rezervaci" and "Zrušit a zapsat poplatek …" / "Zrušit rezervaci". No refund is promised (v1). The
// last preview stays shown while the sheet fades out after the booking was cancelled.
export const CancelSheet = ({ booking, readAt, refreshing, open, onClose, onCancelled }: CancelSheetProps) => {
  const { t, i18n } = useTranslation()
  const titleId = useId()
  const sheet = useSheetLayout()
  const money = useMoney()
  const { exitOnly, backdrop } = useSurfaceDurations()
  const { submit, pending, done, feeChanged } = useCancelBooking(booking, onClose)
  const preview = useLastNonNull(booking.cancellation)
  if (!preview) return null
  const busy = pending || done
  const allowed = booking.cancellation?.allowed ?? false
  const refused = !done && !refreshing && !allowed
  const close = () => {
    if (!busy) onClose()
  }
  const exited = () => {
    if (done) onCancelled()
  }

  const body = (
    <>
      <DialogHeading>
        <Typography id={titleId} variant="h1" component="h2">
          {t('myBookings.cancel.title')}
        </Typography>
        <Typography variant="caption" component="p">
          {t('myBookings.cancel.subtitle', {
            booking: t('myBookings.booking', { activity: booking.activity.name, resource: booking.resource.name }),
            when: formatBookingWhen(booking.date, booking.startMinute, booking.endMinute, i18n.language),
          })}
        </Typography>
      </DialogHeading>
      {(feeChanged || refused) && (
        <Notice tone="accent" role="status">
          <InfoIcon />
          <span>
            {refused ? t(REASON_KEY[booking.cancellation?.reason ?? 'not_active']) : t('myBookings.cancel.feeChanged')}
          </span>
        </Notice>
      )}
      <CancelFeeCard booking={booking} preview={preview} readAt={readAt} />
      <CancelTiers preview={preview} />
      <Actions sheet={sheet}>
        <Button variant="text" fullWidth={sheet} onClick={close} disabled={busy}>
          {t('myBookings.cancel.keep')}
        </Button>
        <ConfirmButton
          fullWidth={sheet}
          loading={pending}
          onClick={() => {
            if (!busy) submit(preview.feeMinor)
          }}
          disabled={!done && (refreshing || !allowed)}
        >
          {done ? (
            <span className="done">
              <CheckIcon />
              {t('myBookings.cancel.cancelled')}
            </span>
          ) : preview.becomesDebt ? (
            t('myBookings.cancel.confirmFee', { price: money(preview.feeMinor) })
          ) : (
            t('myBookings.cancel.confirm')
          )}
        </ConfirmButton>
      </Actions>
    </>
  )

  if (!sheet)
    return (
      <Dialog
        open={open}
        onClose={close}
        aria-labelledby={titleId}
        fullWidth
        disableRestoreFocus={done}
        slotProps={{ transition: { onExited: exited } }}
      >
        <DialogBody>{body}</DialogBody>
      </Dialog>
    )
  return (
    <Modal
      open={open}
      onClose={close}
      aria-labelledby={titleId}
      disableRestoreFocus={done}
      slotProps={{ backdrop: { transitionDuration: backdrop } }}
    >
      <Fade in={open} timeout={exitOnly} onExited={exited}>
        <Sheet role="dialog" aria-modal="true" aria-labelledby={titleId} elevation={0}>
          <Grabber />
          {body}
        </Sheet>
      </Fade>
    </Modal>
  )
}
