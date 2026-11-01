import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useCreditRestoreRestoreExpired } from 'src/api/endpoints/credit/credit'
import { AppDialog } from 'src/components/AppDialog'
import { useCreditRefresh } from 'src/components/credit/useCreditRefresh'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { errorMessageKey } from 'src/utils/apiError'

import { useCardCopy } from './useCardCopy'

type RestoreCreditDialogProps = {
  open: boolean
  customerId: string
  customerName: string
  restorableMinor: number
  // The last expiry among the rows read so far; without it the sentence names no date.
  expiredAt: string | null
  onClose: () => void
}

// G-KC6: one confirmation for a centre admin. It only ever puts back what the expiry took; a figure that has changed
// answers 409 and the drawer reads the new one.
export const RestoreCreditDialog = ({
  open,
  customerId,
  customerName,
  restorableMinor,
  expiredAt,
  onClose,
}: RestoreCreditDialogProps) => {
  const copy = useCardCopy()
  const { t } = copy
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useCreditRefresh(customerId)
  const beat = useConfirmBeat()
  const restore = useCreditRestoreRestoreExpired()
  const amount = copy.money(restorableMinor)
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('creditDesk.restore.title')}
      titleNote={
        <Typography variant="caption" component="span">
          {customerName}
        </Typography>
      }
      onSubmit={(event) => {
        event.preventDefault()
        if (restore.isPending || beat.done) return
        restore.mutate(
          { customerId, data: { expectedMinor: restorableMinor } },
          {
            onSuccess: () => {
              refresh()
              beat.play(onClose)
            },
            onError: (error) => {
              refresh()
              enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
              onClose()
            },
          },
        )
      }}
      submitLabel={t('creditDesk.restore.submit', { amount })}
      doneLabel={t('creditDesk.restore.done')}
      done={beat.done}
      submitting={restore.isPending}
      closeDisabled={restore.isPending}
      sheetOnPhone
    >
      <Typography variant="body1" className="tnum">
        {expiredAt === null
          ? t('creditDesk.restore.sentencePlain', { amount })
          : t('creditDesk.restore.sentence', { amount, date: copy.instantDate(expiredAt) })}
      </Typography>
    </AppDialog>
  )
}
