import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { MenuItem } from '@mui/material'

import { useStaffResendInvitation, useStaffUpdate } from 'src/api/endpoints/staff/staff'
import { mockupTokens } from 'src/app/tokens'
import { EditIcon, LockIcon, MailIcon, ShieldIcon } from 'src/components/icons/icons'
import { ListMenu } from 'src/components/ListMenu.styles'
import { RowMenuButton } from 'src/components/RowMenuButton'
import { errorMessageKey } from 'src/utils/apiError'

import { ResetTwoFactorDialog } from './ResetTwoFactorDialog'
import { staffName } from './staff.format'
import { useStaffRefresh } from './useStaffRefresh'

import type { StaffMemberDto } from 'src/api/model'

type StaffRowMenuProps = { member: StaffMemberDto; self: boolean; onEdit: (member: StaffMemberDto) => void }

// Row actions: edit, resend the invitation while two-factor setup is pending, reset an activated colleague's
// two-factor sign-in (G-A2), deactivate or reactivate. The own row offers none of these but the resend (the api
// refuses OWN_ACCESS_CHANGE anyway).
export const StaffRowMenu = ({ member, self, onEdit }: StaffRowMenuProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useStaffRefresh()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [resetting, setResetting] = useState(false)
  const updateStaff = useStaffUpdate()
  const resend = useStaffResendInvitation()
  const menuId = useId()
  const deactivated = member.deactivatedAt !== null
  const canEdit = !deactivated && !self
  const canResend = !deactivated && !member.twoFactorActive
  const canReset = !deactivated && !self && member.twoFactorActive
  const canToggle = !self
  const close = () => {
    setAnchor(null)
  }
  const feedback = (successKey: string) => ({
    onSuccess: () => {
      enqueueSnackbar(t(successKey), { variant: 'success' })
    },
    onSettled: refresh,
    onError: (error: unknown) => enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' }),
  })

  if (!canEdit && !canResend && !canToggle) return null
  return (
    <>
      <RowMenuButton
        label={t('staff.menu.label', { name: staffName(member) })}
        menuId={menuId}
        open={anchor !== null}
        onOpen={setAnchor}
      />
      <ListMenu
        menuWidth={mockupTokens.staff.menuWidth}
        id={menuId}
        anchorEl={anchor}
        open={anchor !== null}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        {canEdit && (
          <MenuItem
            onClick={() => {
              close()
              onEdit(member)
            }}
          >
            <EditIcon />
            {t('staff.menu.edit')}
          </MenuItem>
        )}
        {canResend && (
          <MenuItem
            onClick={() => {
              close()
              resend.mutate({ staffMemberId: member.id }, feedback('staff.toast.resent'))
            }}
          >
            <MailIcon />
            {t('staff.menu.resend')}
          </MenuItem>
        )}
        {canReset && (
          <MenuItem
            onClick={() => {
              close()
              setResetting(true)
            }}
          >
            <ShieldIcon />
            {t('staff.menu.resetTwoFactor')}
          </MenuItem>
        )}
        {canToggle && (
          <MenuItem
            onClick={() => {
              close()
              updateStaff.mutate(
                { staffMemberId: member.id, data: { deactivated: !deactivated } },
                feedback(deactivated ? 'staff.toast.reactivated' : 'staff.toast.deactivated'),
              )
            }}
          >
            <LockIcon />
            {t(deactivated ? 'staff.menu.reactivate' : 'staff.menu.deactivate')}
          </MenuItem>
        )}
      </ListMenu>
      <ResetTwoFactorDialog
        member={member}
        open={resetting}
        onClose={() => {
          setResetting(false)
        }}
      />
    </>
  )
}
