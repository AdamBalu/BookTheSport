import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useStaffResetTwoFactor } from 'src/api/endpoints/staff/staff'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { Avatar } from 'src/components/Avatar'
import { CaptionError } from 'src/components/CaptionError'
import { FlatRow } from 'src/components/check-in/CheckInPanel.styles'
import { AlertIcon } from 'src/components/icons/icons'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { resetTwoFactorErrorKey } from 'src/utils/resetTwoFactorError'

import { staffInitials, staffName } from './staff.format'
import { useStaffRefresh } from './useStaffRefresh'

import type { SubmitEventHandler } from 'react'
import type { StaffMemberDto } from 'src/api/model'

type ResetTwoFactorDialogProps = { member: StaffMemberDto; open: boolean; onClose: () => void }

// "Obnovit dvoufázové přihlášení" for a colleague who lost the authenticator (G-A2). It stays open on a failure, the
// state in place, so pressing again is the retry.
export const ResetTwoFactorDialog = ({ member, open, onClose }: ResetTwoFactorDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useStaffRefresh()
  const resetTwoFactor = useStaffResetTwoFactor()
  const beat = useConfirmBeat()
  const close = () => {
    resetTwoFactor.reset()
    onClose()
  }
  const onSubmit: SubmitEventHandler<HTMLFormElement> = (event) => {
    event.preventDefault()
    if (beat.done) return
    resetTwoFactor.mutate(
      { staffMemberId: member.id },
      {
        onSuccess: () => {
          beat.play(() => {
            close()
            enqueueSnackbar(t('staff.resetTwoFactor.sent', { email: member.email }), { variant: 'success' })
          })
        },
        onSettled: refresh,
      },
    )
  }
  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t('staff.resetTwoFactor.title')}
      width={mockupTokens.staff.resetDialogWidth}
      onSubmit={onSubmit}
      submitLabel={t('staff.resetTwoFactor.submit')}
      submittingLabel={t('staff.resetTwoFactor.submit')}
      submitting={resetTwoFactor.isPending}
      closeDisabled={resetTwoFactor.isPending || beat.done}
      doneLabel={t('staff.resetTwoFactor.done')}
      done={beat.done}
    >
      <FlatRow>
        <Avatar aria-hidden>{staffInitials(member)}</Avatar>
        <div className="grow">
          <Typography variant="subtitle1">{staffName(member)}</Typography>
          <Typography variant="caption" component="p">
            {member.email}
          </Typography>
        </div>
      </FlatRow>
      <Typography component="p">{t('staff.resetTwoFactor.body')}</Typography>
      {resetTwoFactor.isError && (
        <CaptionError role="alert">
          <AlertIcon />
          {t(resetTwoFactorErrorKey(resetTwoFactor.error))}
        </CaptionError>
      )}
    </AppDialog>
  )
}
