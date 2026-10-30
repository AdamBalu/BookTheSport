import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Card, Typography } from '@mui/material'

import { useActivitiesGetAll, useResourcesGetAll } from 'src/api/endpoints/catalogue/catalogue'
import { AlertIcon, CourtIcon } from 'src/components/icons/icons'
import { StateView } from 'src/components/StateView'

import { ActivityEditor } from './ActivityEditor'
import { CATALOGUE_PAGE_SIZE } from './catalogue.format'
import { CatalogueHeader } from './CatalogueHeader'
import { NewActivityDialog } from './NewActivityDialog'
import { ResourcesSkeleton } from './ResourcesSkeleton'
import { EmptyCatalogue } from './ResourcesView.styles'

// screen-admin-resources: the centre's sports on the left, the selected sport's courts, booking lengths, pick modes
// and add-ons on the right (RES-1, RES-3, RES-4, RES-5, RES-8, BKG-14).
export const ResourcesView = () => {
  const { t } = useTranslation()
  const activities = useActivitiesGetAll({ includeArchived: true, pageSize: CATALOGUE_PAGE_SIZE })
  const resources = useResourcesGetAll({ pageSize: CATALOGUE_PAGE_SIZE })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  if (activities.isPending || resources.isPending) return <ResourcesSkeleton />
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
          <EmptyCatalogue>
            <CourtIcon />
            <Typography variant="subtitle1">{t('catalogue.empty')}</Typography>
          </EmptyCatalogue>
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
