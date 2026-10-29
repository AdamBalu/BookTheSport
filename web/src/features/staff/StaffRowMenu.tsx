import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { IconButton, Menu, MenuItem } from '@mui/material'

import { useStaffResendInvitation, useStaffUpdate } from 'src/api/endpoints/staff/staff'
import { DotsIcon } from 'src/components/icons/icons'
import { errorMessageKey } from 'src/utils/apiError'

import { staffName } from './staff.format'
import { useStaffRefresh } from './useStaffRefresh'

import type { StaffMemberDto } from 'src/api/model'

type StaffRowMenuProps = { member: StaffMemberDto; self: boolean; onEdit: (member: StaffMemberDto) => void }

// Row actions: edit, resend the invitation while two-factor setup is pending, deactivate or reactivate. The own row
// offers neither edit nor deactivation (the api refuses OWN_ACCESS_CHANGE anyway).
export const StaffRowMenu = ({ member, self, onEdit }: StaffRowMenuProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useStaffRefresh()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const updateStaff = useStaffUpdate()
  const resend = useStaffResendInvitation()
  const menuId = useId()
  const deactivated = member.deactivatedAt !== null
  const canEdit = !deactivated && !self
  const canResend = !deactivated && !member.twoFactorActive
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
      <IconButton
        aria-label={t('staff.menu.label', { name: staffName(member) })}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        aria-controls={anchor ? menuId : undefined}
        onClick={(event) => {
          setAnchor(event.currentTarget)
        }}
      >
        <DotsIcon />
      </IconButton>
      <Menu id={menuId} anchorEl={anchor} open={anchor !== null} onClose={close}>
        {canEdit && (
          <MenuItem
            onClick={() => {
              close()
              onEdit(member)
            }}
          >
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
            {t('staff.menu.resend')}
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
            {t(deactivated ? 'staff.menu.reactivate' : 'staff.menu.deactivate')}
          </MenuItem>
        )}
      </Menu>
    </>
  )
}
