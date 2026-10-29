import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'

import { useStaffGetAll } from 'src/api/endpoints/staff/staff'
import { Grid2 } from 'src/components/Grid2'
import { MailIcon, SettingsIcon, UsersIcon } from 'src/components/icons/icons'

import { StaffDialog } from './StaffDialog'
import { StaffTable } from './StaffTable'
import { StaffTableSkeleton } from './StaffTableSkeleton'
import { Header, RoleCard, TitleBlock } from './StaffView.styles'

import type { StaffMemberDto } from 'src/api/model'

type DialogState = { open: false } | { open: true; member: StaffMemberDto | null }

// screen-admin-staff: the centre's staff with roles, extra permissions and two-factor state; invite and edit.
export const StaffView = () => {
  const { t } = useTranslation()
  const staff = useStaffGetAll()
  const [dialog, setDialog] = useState<DialogState>({ open: false })
  const openDialog = (member: StaffMemberDto | null) => {
    setDialog({ open: true, member })
  }

  return (
    <>
      <Header>
        <TitleBlock>
          <Typography variant="h1">{t('staff.title')}</Typography>
          {staff.isSuccess && (
            <Typography variant="caption" component="p">
              {t('staff.summary', { count: staff.data.total })}
            </Typography>
          )}
        </TitleBlock>
        <Button
          size="small"
          startIcon={<MailIcon />}
          onClick={() => {
            openDialog(null)
          }}
        >
          {t('staff.invite')}
        </Button>
      </Header>
      {staff.isPending && <StaffTableSkeleton />}
      {staff.isError && <Typography role="alert">{t('staff.loadError')}</Typography>}
      {staff.isSuccess && <StaffTable members={staff.data.data} onEdit={openDialog} />}
      <Grid2 stackOnPhone>
        <RoleCard>
          <div>
            <UsersIcon />
            <Typography variant="subtitle1">{t('staff.role.reception')}</Typography>
          </div>
          <Typography variant="caption">{t('staff.roleDescription.reception')}</Typography>
        </RoleCard>
        <RoleCard>
          <div>
            <SettingsIcon />
            <Typography variant="subtitle1">{t('staff.role.centre_admin')}</Typography>
          </div>
          <Typography variant="caption">{t('staff.roleDescription.centre_admin')}</Typography>
        </RoleCard>
      </Grid2>
      <StaffDialog
        member={dialog.open ? dialog.member : null}
        open={dialog.open}
        onClose={() => {
          setDialog({ open: false })
        }}
      />
    </>
  )
}
