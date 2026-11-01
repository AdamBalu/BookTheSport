import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, Typography } from '@mui/material'

import {
  type ActivitiesGetAllQueryResult,
  type ResourcesGetAllQueryResult,
  useActivitiesGetAll,
  useResourcesGetAll,
} from 'src/api/endpoints/catalogue/catalogue'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon, CourtIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { StateView } from 'src/components/StateView'

import { ActivityEditor } from './ActivityEditor'
import { CATALOGUE_PAGE_SIZE } from './catalogue.format'
import { CatalogueHeader } from './CatalogueHeader'
import { NewActivityDialog } from './NewActivityDialog'
import { ResourcesSkeleton } from './ResourcesSkeleton'

import type { UseQueryResult } from '@tanstack/react-query'

// screen-admin-resources: the centre's sports on the left, the selected sport's courts, booking lengths, pick modes
// and add-ons on the right (RES-1, RES-3, RES-4, RES-5, RES-8, BKG-14).
type ResourcesContentProps = {
  activities: UseQueryResult<ActivitiesGetAllQueryResult, unknown>
  resources: UseQueryResult<ResourcesGetAllQueryResult, unknown>
}

const ResourcesContent = ({ activities, resources }: ResourcesContentProps) => {
  const { t } = useTranslation()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  if (activities.isPending || resources.isPending) return null
  if (activities.isError || resources.isError)
    return (
      <StateView
        inline
        tone="warning"
        icon={<AlertIcon />}
        title={t('catalogue.loadError')}
        message={t('common.error.retryLater')}
        action={
          <Button
            loading={activities.isFetching || resources.isFetching}
            onClick={() => {
              void activities.refetch()
              void resources.refetch()
            }}
          >
            {t('common.action.reload')}
          </Button>
        }
      />
    )

  const all = activities.data.data
  const active = all.filter((activity) => activity.archivedAt === null)
  const archived = all.filter((activity) => activity.archivedAt !== null)
  const selected = all.find((activity) => activity.id === selectedId) ?? active[0] ?? archived[0]

  if (!selected)
    return (
      <>
        <CatalogueHeader
          summary={t('catalogue.summaryEmpty')}
          onNew={() => {
            setCreating(true)
          }}
        />
        <Card>
          <EmptyBlock>
            <CourtIcon />
            <Typography variant="subtitle1">{t('catalogue.empty')}</Typography>
          </EmptyBlock>
        </Card>
        <NewActivityDialog
          open={creating}
          onClose={() => {
            setCreating(false)
          }}
          onCreated={(created) => {
            setSelectedId(created.id)
          }}
        />
      </>
    )

  return (
    <ActivityEditor
      summary={t('catalogue.summary', {
        activities: t('catalogue.activityCount', { count: active.length }),
        resources: t('catalogue.resourceCount', { count: resources.data.total }),
      })}
      activities={active}
      archived={archived}
      resources={resources.data.data}
      selected={selected}
      onSelect={setSelectedId}
    />
  )
}

export const ResourcesView = () => {
  const activities = useActivitiesGetAll({ includeArchived: true, pageSize: CATALOGUE_PAGE_SIZE })
  const resources = useResourcesGetAll({ pageSize: CATALOGUE_PAGE_SIZE })
  return (
    <LoadSwap loading={activities.isPending || resources.isPending} skeleton={<ResourcesSkeleton />}>
      <ResourcesContent activities={activities} resources={resources} />
    </LoadSwap>
  )
}
