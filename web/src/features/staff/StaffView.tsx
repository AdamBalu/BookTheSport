import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'

import { useStaffGetAll } from 'src/api/endpoints/staff/staff'
import { useMe } from 'src/auth/useMe'
import { Grid2 } from 'src/components/Grid2'
import { AlertIcon, MailIcon, SettingsIcon, UsersIcon } from 'src/components/icons/icons'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { StateView } from 'src/components/StateView'

import { StaffDialog } from './StaffDialog'
import { StaffTable } from './StaffTable'
import { StaffTableSkeleton } from './StaffTableSkeleton'
import { RoleCard } from './StaffView.styles'

import type { StaffMemberDto } from 'src/api/model'

// A centre's whole staff on one page; the count says so when a centre ever outgrows it.
const STAFF_PAGE_SIZE = 200

type DialogState = { open: false } | { open: true; member: StaffMemberDto | null }

// screen-admin-staff: the centre's staff with roles, extra permissions and two-factor state; invite and edit.
export const StaffView = () => {
  const { t } = useTranslation()
  const staff = useStaffGetAll({ pageSize: STAFF_PAGE_SIZE })
  const selfId = useMe().data?.staff?.staffMemberId ?? null
  const [dialog, setDialog] = useState<DialogState>({ open: false })
  const openDialog = (member: StaffMemberDto | null) => {
    setDialog({ open: true, member })
  }

  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('staff.title')}</Typography>
          {staff.isSuccess && (
            <Typography variant="caption" component="p">
              {t('staff.summary', { count: staff.data.total })}
              {staff.data.total > staff.data.data.length &&
                ` ${t('staff.shown', { shown: staff.data.data.length, total: staff.data.total })}`}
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
      </PageHeader>
      {staff.isPending && <StaffTableSkeleton />}
      {staff.isError && (
        <StateView
          inline
          tone="warning"
          icon={<AlertIcon />}
          title={t('staff.loadError')}
          message={t('common.error.retryLater')}
          action={
            <Button
              onClick={() => {
                void staff.refetch()
              }}
            >
              {t('common.action.reload')}
            </Button>
          }
        />
      )}
      {staff.isSuccess && <StaffTable members={staff.data.data} selfId={selfId} onEdit={openDialog} />}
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
