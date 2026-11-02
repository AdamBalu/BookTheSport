import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentreModules } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { AlertIcon, PlusIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { StateView } from 'src/components/StateView'
import { useItemDialog } from 'src/components/useItemDialog'

import { ArchivedGroups } from './ArchivedGroups'
import { useAllCustomerGroups } from './customerGroups.queries'
import { GroupsColumn } from './CustomerGroupsView.styles'
import { GroupDialog } from './GroupDialog'
import { GroupsTable } from './GroupsTable'
import { GroupsTableSkeleton } from './GroupsTableSkeleton'

import type { CustomerGroupDto } from 'src/api/model'

// screen-admin-customer-groups (PRC-3, PRC-4, XC-26): the centre's groups, the price-list columns, with the way in,
// the validity rule and today's members; create and edit in the group dialog, archived groups behind their tail.
export const CustomerGroupsView = () => {
  const { t } = useTranslation()
  const groups = useAllCustomerGroups()
  const dialog = useItemDialog<CustomerGroupDto>()
  const all = groups.data ?? []
  const { reservations } = useCentreModules()

  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('customerGroups.title')}</Typography>
          <Typography variant="caption" component="p">
            {t(reservations ? 'customerGroups.caption' : 'customerGroups.captionNoPrices')}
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
      {groups.isError && (
        <StateView
          inline
          tone="warning"
          icon={<AlertIcon />}
          title={t('customerGroups.loadError')}
          message={t('common.error.retryLater')}
          action={
            <Button
              loading={groups.isFetching}
              onClick={() => {
                void groups.refetch()
              }}
            >
              {t('common.action.reload')}
            </Button>
          }
        />
      )}
      <LoadSwap loading={groups.isPending} skeleton={<GroupsTableSkeleton />}>
        {groups.isSuccess && (
          <GroupsColumn>
            <GroupsTable groups={all.filter((group) => group.archivedAt === null)} onEdit={dialog.show} />
            <ArchivedGroups groups={all.filter((group) => group.archivedAt !== null)} />
          </GroupsColumn>
        )}
      </LoadSwap>
      <GroupDialog open={dialog.open} group={dialog.item} onClose={dialog.close} />
    </>
  )
}
