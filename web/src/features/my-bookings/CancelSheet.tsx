import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Dialog, Fade, Modal, Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { CheckIcon, InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { Grabber, Sheet } from 'src/components/surface/ResponsiveSurface.styles'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { DialogBody, DialogHeading } from 'src/components/TermsDialog.styles'
import { formatBookingWhen } from 'src/utils/bookingFormat'

import { CancelFeeCard } from './CancelFeeCard'
import { Actions, ConfirmButton } from './CancelSheet.styles'
import { CancelTiers } from './CancelTiers'
import { useCancelBooking } from './useCancelBooking'

import type { MyBookingDto } from 'src/api/model'

type CancelSheetProps = { booking: MyBookingDto; open: boolean; onClose: () => void }

// screen-booking-detail's cancel sheet (phone) / dialog (desktop): the fee now, the debt or the courts that stay, the
// tiers, "Zrušit a zapsat poplatek …" or "Zrušit rezervaci", and "Ponechat rezervaci". No refund is promised (v1).
export const CancelSheet = ({ booking, open, onClose }: CancelSheetProps) => {
  const { t, i18n } = useTranslation()
  const titleId = useId()
  const sheet = useSheetLayout()
  const money = useMoney()
  const { submit, pending, done, feeChanged } = useCancelBooking(booking, onClose)
  const preview = booking.cancellation
  if (!preview) return null
  const busy = pending || done
  const close = () => {
    if (!busy) onClose()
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
      {feeChanged && (
        <Notice tone="accent" role="status">
          <InfoIcon />
          <span>{t('myBookings.cancel.feeChanged')}</span>
        </Notice>
      )}
      <CancelFeeCard booking={booking} />
      <CancelTiers preview={preview} />
      <Actions sheet={sheet}>
        <ConfirmButton
          fullWidth={sheet}
          loading={pending}
          onClick={() => {
            if (!busy) submit(preview.feeMinor)
          }}
          disabled={!preview.allowed}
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
        <Button variant="text" fullWidth={sheet} onClick={close} disabled={busy}>
          {t('myBookings.cancel.keep')}
        </Button>
      </Actions>
    </>
  )

  if (!sheet)
    return (
      <Dialog open={open} onClose={close} aria-labelledby={titleId} fullWidth>
        <DialogBody>{body}</DialogBody>
      </Dialog>
    )
  return (
    <Modal open={open} onClose={close} aria-labelledby={titleId}>
      <Fade in={open}>
        <Sheet role="dialog" aria-modal="true" aria-labelledby={titleId} elevation={0}>
          <Grabber />
          {body}
        </Sheet>
      </Fade>
    </Modal>
  )
}
