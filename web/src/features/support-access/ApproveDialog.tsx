import { Typography } from '@mui/material'

import { useSupportGrantsApprove } from 'src/api/endpoints/support-grants/support-grants'
import { AppDialog } from 'src/components/AppDialog'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { HOUR_MS } from 'src/utils/supportGrant'

import { granteeName } from './supportAccess.format'
import { useGrantFeedback } from './useGrantFeedback'

import type { ApproveSupportGrantReqDtoHours, SupportGrantDto } from 'src/api/model'

type ApproveDialogProps = {
  grant: SupportGrantDto
  hours: ApproveSupportGrantReqDtoHours
  open: boolean
  onClose: () => void
}

// "Schválit" on a pending request (G-S1, owner: an approval is confirmed explicitly): who gets what until when, then
// the confirm interaction; the grant then moves to "Aktivní přístup".
export const ApproveDialog = ({ grant, hours, open, onClose }: ApproveDialogProps) => {
  const { t, when, succeeded, failed } = useGrantFeedback()
  const approve = useSupportGrantsApprove()
  const beat = useConfirmBeat()
  const until = when(new Date(Date.now() + hours * HOUR_MS).toISOString(), { absolute: true })
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('supportAccess.approve.title')}
      onSubmit={(event) => {
        event.preventDefault()
        approve.mutate(
          { grantId: grant.id, data: { hours } },
          {
            onSuccess: () => {
              beat.play(() => {
                onClose()
                succeeded(t('supportAccess.toast.approved', { name: granteeName(grant, t) }))
              })
            },
            onError: (error) => {
              onClose()
              failed(error)
            },
          },
        )
      }}
      submitLabel={t('supportAccess.approve.submit', { hours })}
      submitting={approve.isPending}
      doneLabel={t('supportAccess.approve.done')}
      done={beat.done}
      closeDisabled={approve.isPending || beat.done}
    >
      <Typography variant="body1">
        {t('supportAccess.approve.body', { name: granteeName(grant, t), hours, until })}
      </Typography>
    </AppDialog>
  )
}
