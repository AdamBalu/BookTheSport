import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Card, Typography } from '@mui/material'

import {
  type ActivitiesGetAllQueryResult,
  type ResourcesGetAllQueryResult,
  useActivitiesGetAll,
  useResourcesGetAll,
} from 'src/api/endpoints/catalogue/catalogue'
import {
  type CustomerGroupsGetAllQueryResult,
  useCustomerGroupsGetAll,
} from 'src/api/endpoints/customer-groups/customer-groups'
import { ADMIN_RESOURCES_ROUTE } from 'src/app/routes'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon, CourtIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { StateView } from 'src/components/StateView'

import { ActivityPriceLists } from './ActivityPriceLists'
import { CATALOGUE_LIST, courtsOf, GROUP_LIST } from './priceLists.format'
import { PriceListsHeader } from './PriceListsHeader'
import { PriceListsSkeleton } from './PriceListsSkeleton'

import type { UseQueryResult } from '@tanstack/react-query'

// screen-admin-price-lists (PRC-1–PRC-10, RES-8): a sport's effective-dated price lists, the grid of day sets and
// bands per customer group, surcharges, and a server-priced preview of the unsaved form.
type PriceListsContentProps = {
  activities: UseQueryResult<ActivitiesGetAllQueryResult, unknown>
  resources: UseQueryResult<ResourcesGetAllQueryResult, unknown>
  groups: UseQueryResult<CustomerGroupsGetAllQueryResult, unknown>
}

const PriceListsContent = ({ activities, resources, groups }: PriceListsContentProps) => {
  const { t } = useTranslation()
  const [activityId, setActivityId] = useState<string | null>(null)

  if (activities.isPending || resources.isPending || groups.isPending) return null
  if (activities.isError || resources.isError || groups.isError)
    return (
      <StateView
        inline
        tone="warning"
        icon={<AlertIcon />}
        title={t('priceLists.loadError')}
        message={t('common.error.retryLater')}
        action={
          <Button
            loading={activities.isFetching || resources.isFetching || groups.isFetching}
            onClick={() => {
              void activities.refetch()
              void resources.refetch()
              void groups.refetch()
            }}
          >
            {t('common.action.reload')}
          </Button>
        }
      />
    )

  const open = activities.data.data.filter((activity) => activity.archivedAt === null && activity.bookable)
  const selected = open.find((activity) => activity.id === activityId) ?? open[0]
  if (!selected)
    return (
      <>
        <PriceListsHeader />
        <Card>
          <EmptyBlock>
            <CourtIcon />
            <Typography variant="subtitle1">{t('priceLists.empty.noActivity')}</Typography>
            <Button size="small" component={Link} to={ADMIN_RESOURCES_ROUTE}>
              {t('priceLists.empty.toResources')}
            </Button>
          </EmptyBlock>
        </Card>
      </>
    )

  return (
    <ActivityPriceLists
      key={selected.id}
      activity={selected}
      activities={open}
      courts={courtsOf(resources.data.data, selected.id)}
      groups={groups.data.data}
      onActivity={setActivityId}
    />
  )
}

export const PriceListsView = () => {
  const activities = useActivitiesGetAll(CATALOGUE_LIST)
  const resources = useResourcesGetAll(CATALOGUE_LIST)
  const groups = useCustomerGroupsGetAll(GROUP_LIST)
  return (
    <LoadSwap
      loading={activities.isPending || resources.isPending || groups.isPending}
      skeleton={<PriceListsSkeleton />}
    >
      <PriceListsContent activities={activities} resources={resources} groups={groups} />
    </LoadSwap>
  )
}
