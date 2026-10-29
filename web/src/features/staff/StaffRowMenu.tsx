import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { IconButton, Menu, MenuItem } from '@mui/material'

import { useStaffResendInvitation, useStaffUpdate } from 'src/api/endpoints/staff/staff'
import { DotsIcon } from 'src/components/icons/icons'
import { errorMessageKey } from 'src/utils/apiError'

import { staffName } from './staff.format'
import { useStaffRefresh } from './useStaffRefresh'

import type { StaffMemberDto } from 'src/api/model'

type StaffRowMenuProps = { member: StaffMemberDto; onEdit: (member: StaffMemberDto) => void }

// Row actions: edit, resend the invitation while two-factor setup is pending, deactivate or reactivate.
export const StaffRowMenu = ({ member, onEdit }: StaffRowMenuProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useStaffRefresh()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const updateStaff = useStaffUpdate()
  const resend = useStaffResendInvitation()
  const deactivated = member.deactivatedAt !== null
  const close = () => {
    setAnchor(null)
  }
  const feedback = (successKey: string) => ({
    onSuccess: () => {
      refresh()
      enqueueSnackbar(t(successKey), { variant: 'success' })
    },
    onError: (error: unknown) => enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' }),
  })

  return (
    <>
      <IconButton
        aria-label={t('staff.menu.label', { name: staffName(member) })}
        aria-haspopup="menu"
        onClick={(event) => {
          setAnchor(event.currentTarget)
        }}
      >
        <DotsIcon />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={close}>
        {!deactivated && (
          <MenuItem
            onClick={() => {
              close()
              onEdit(member)
            }}
          >
            {t('staff.menu.edit')}
          </MenuItem>
        )}
        {!deactivated && !member.twoFactorActive && (
          <MenuItem
            onClick={() => {
              close()
              resend.mutate({ staffMemberId: member.id }, feedback('staff.toast.resent'))
            }}
          >
            {t('staff.menu.resend')}
          </MenuItem>
        )}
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
      </Menu>
    </>
  )
}
