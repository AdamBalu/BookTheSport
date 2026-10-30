import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'

import { useCustomerGroupsGetAll } from 'src/api/endpoints/customer-groups/customer-groups'
import { AdminNote } from 'src/components/AdminNote'
import { Grid2 } from 'src/components/Grid2'
import { AlertIcon, InfoIcon, PlusIcon, ShieldIcon, UserIcon } from 'src/components/icons/icons'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { StackCard } from 'src/components/StackCard'
import { StateView } from 'src/components/StateView'
import { useItemDialog } from 'src/components/useItemDialog'

import { ArchivedGroups } from './ArchivedGroups'
import { GROUP_LIST } from './customerGroups.format'
import { GroupsColumn } from './CustomerGroupsView.styles'
import { GroupDialog } from './GroupDialog'
import { GroupsTable } from './GroupsTable'
import { GroupsTableSkeleton } from './GroupsTableSkeleton'

import type { CustomerGroupDto } from 'src/api/model'

// The "Členstvím" card waits for the membership join rule of passes (D5); two ways in are explained.
const EXPLAINED = [
  { rule: 'manual', icon: <UserIcon /> },
  { rule: 'desk_verified', icon: <ShieldIcon /> },
] as const

// screen-admin-customer-groups (PRC-3, PRC-4, XC-26): the centre's groups, the price-list columns, with the way in,
// the validity rule and today's members; create and edit in the group dialog, archived groups behind their tail.
export const CustomerGroupsView = () => {
  const { t } = useTranslation()
  const groups = useCustomerGroupsGetAll(GROUP_LIST)
  const dialog = useItemDialog<CustomerGroupDto>()
  const all = groups.data?.data ?? []

  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('customerGroups.title')}</Typography>
          <Typography variant="caption" component="p">
            {t('customerGroups.caption')}
          </Typography>
        </TitleBlock>
        <Button
          size="small"
          startIcon={<PlusIcon />}
          onClick={() => {
            dialog.show(null)
          }}
        >
          {t('customerGroups.new')}
        </Button>
      </PageHeader>
      {groups.isPending && <GroupsTableSkeleton />}
      {groups.isError && (
        <StateView
          inline
          tone="warning"
          icon={<AlertIcon />}
          title={t('customerGroups.loadError')}
          message={t('common.error.retryLater')}
          action={
            <Button
              onClick={() => {
                void groups.refetch()
              }}
            >
              {t('common.action.reload')}
            </Button>
          }
        />
      )}
      {groups.isSuccess && (
        <GroupsColumn>
          <GroupsTable groups={all.filter((group) => group.archivedAt === null)} onEdit={dialog.show} />
          <ArchivedGroups groups={all.filter((group) => group.archivedAt !== null)} />
        </GroupsColumn>
      )}
      <Grid2 stackOnPhone>
        {EXPLAINED.map(({ rule, icon }) => (
          <StackCard key={rule}>
            {icon}
            <Typography variant="subtitle1">{t(`customerGroups.explainer.${rule}.title`)}</Typography>
            <Typography variant="caption">{t(`customerGroups.explainer.${rule}.text`)}</Typography>
          </StackCard>
        ))}
      </Grid2>
      <AdminNote tone="accent">
        <InfoIcon />
        <Typography variant="inherit" component="p">
          {t('customerGroups.note')}
        </Typography>
      </AdminNote>
      <GroupDialog open={dialog.open} group={dialog.item} onClose={dialog.close} />
    </>
  )
}
