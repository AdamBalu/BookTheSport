import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  type ActivitiesGetAllQueryResult,
  type ResourcesGetAllQueryResult,
  useActivitiesGetAll,
  useResourcesGetAll,
} from 'src/api/endpoints/catalogue/catalogue'
import { useCentreModules } from 'src/centre/useCentre'
import { LoadSwap } from 'src/components/motion/LoadSwap'

import { ActivityEditor } from './ActivityEditor'
import { CATALOGUE_PAGE_SIZE } from './catalogue.format'
import { CatalogueEmpty } from './CatalogueEmpty'
import { CatalogueLoadError } from './CatalogueLoadError'
import { ResourcesSkeleton } from './ResourcesSkeleton'
import { SportsCatalogue } from './SportsCatalogue'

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

  if (activities.isPending || resources.isPending) return null
  if (activities.isError || resources.isError)
    return (
      <CatalogueLoadError
        retrying={activities.isFetching || resources.isFetching}
        onRetry={() => {
          void activities.refetch()
          void resources.refetch()
        }}
      />
    )

  const all = activities.data.data
  const active = all.filter((activity) => activity.archivedAt === null)
  const archived = all.filter((activity) => activity.archivedAt !== null)
  const selected = all.find((activity) => activity.id === selectedId) ?? active[0] ?? archived[0]

  if (!selected)
    return (
      <CatalogueEmpty
        onCreated={(created) => {
          setSelectedId(created.id)
        }}
      />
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

const CourtsCatalogue = () => {
  const activities = useActivitiesGetAll({ includeArchived: true, pageSize: CATALOGUE_PAGE_SIZE })
  const resources = useResourcesGetAll({ pageSize: CATALOGUE_PAGE_SIZE })
  return (
    <LoadSwap loading={activities.isPending || resources.isPending} skeleton={<ResourcesSkeleton />}>
      <ResourcesContent activities={activities} resources={resources} />
    </LoadSwap>
  )
}

export const ResourcesView = () => (useCentreModules().reservations ? <CourtsCatalogue /> : <SportsCatalogue />)
