import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useStaffGetAll } from 'src/api/endpoints/staff/staff'
import { mockupTokens } from 'src/app/tokens'
import { useMe } from 'src/auth/useMe'
import { Button } from 'src/components/Button'
import { AlertIcon, MailIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { CaptionBone, PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { StateView } from 'src/components/StateView'

import { StaffDialog } from './StaffDialog'
import { StaffTable } from './StaffTable'
import { StaffTableSkeleton } from './StaffTableSkeleton'

import type { StaffWithLogin } from './staff.format'

// A centre's whole staff on one page; the count says so when a centre ever outgrows it.
const STAFF_PAGE_SIZE = 200

type DialogState = { open: false } | { open: true; member: StaffWithLogin | null }

// screen-admin-staff: the centre's staff with roles, extra permissions and two-factor state; invite and edit.
export const StaffView = () => {
  const { t } = useTranslation()
  const staff = useStaffGetAll({ pageSize: STAFF_PAGE_SIZE })
  const selfId = useMe().data?.staff?.staffMemberId ?? null
  const [dialog, setDialog] = useState<DialogState>({ open: false })
  const openDialog = (member: StaffWithLogin | null) => {
    setDialog({ open: true, member })
  }

  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('staff.title')}</Typography>
          {!staff.isError && (
            <Typography variant="caption" component="p">
              <LoadSwap
                inline
                loading={staff.isPending}
                skeleton={<CaptionBone variant="text" phone={mockupTokens.headerBones.staffCaptionPhone} />}
              >
                {staff.isSuccess && t('staff.summary', { count: staff.data.total })}
                {staff.isSuccess &&
                  staff.data.total > staff.data.data.length &&
                  ` ${t('staff.shown', { shown: staff.data.data.length, total: staff.data.total })}`}
              </LoadSwap>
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
      {staff.isError && (
        <StateView
          inline
          tone="warning"
          icon={<AlertIcon />}
          title={t('staff.loadError')}
          message={t('common.error.retryLater')}
          action={
            <Button
              loading={staff.isFetching}
              onClick={() => {
                void staff.refetch()
              }}
            >
              {t('common.action.reload')}
            </Button>
          }
        />
      )}
      <LoadSwap loading={staff.isPending} skeleton={<StaffTableSkeleton />}>
        {staff.isSuccess && <StaffTable members={staff.data.data} selfId={selfId} onEdit={openDialog} />}
      </LoadSwap>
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
