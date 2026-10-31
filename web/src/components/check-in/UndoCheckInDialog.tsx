import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useCheckInUndo } from 'src/api/endpoints/check-in/check-in'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { useCheckInRefresh } from './useCheckInRefresh'
import { useOncePerVersion } from './useOncePerVersion'

import type { CheckInViewDto } from 'src/api/model'

type UndoCheckInDialogProps = {
  open: boolean
  bookingId: string
  expectedVersion: number
  // "Jana Nováková · 18:00 Kurt 2".
  subject: string
  onUndone: (view: CheckInViewDto) => void
  // Someone else changed the booking, or the api refused: what is shown is stale.
  onChanged: () => void
  onClose: () => void
}

// G-K7's confirm, the same from the result and from the calendar's panel.
export const UndoCheckInDialog = ({
  open,
  bookingId,
  expectedVersion,
  subject,
  onUndone,
  onChanged,
  onClose,
}: UndoCheckInDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useCheckInRefresh()
  const once = useOncePerVersion()
  const undo = useCheckInUndo({
    mutation: {
      onSettled: (view) => {
        refresh([bookingId], view?.customer.id ?? null)
      },
    },
  })
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('checkIn.undo.title')}
      onSubmit={(event) => {
        event.preventDefault()
        if (!once.claim(bookingId, expectedVersion)) return
        undo.mutate(
          { bookingId, data: { expectedVersion } },
          {
            onSuccess: (view) => {
              onClose()
              onUndone(view)
            },
            onError: (error) => {
              once.release()
              if (apiErrorCode(error) !== 'BOOKING_CHANGED')
                enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
              onClose()
              onChanged()
            },
          },
        )
      }}
      submitLabel={t('checkIn.undo.action')}
      submitting={undo.isPending}
      closeDisabled={undo.isPending}
      width={mockupTokens.checkIn.undoDialogWidth}
    >
      <Typography variant="body1">{t('checkIn.undo.body', { subject })}</Typography>
    </AppDialog>
  )
}
