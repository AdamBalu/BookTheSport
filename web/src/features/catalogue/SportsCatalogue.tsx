import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { type ActivitiesGetAllQueryResult, useActivitiesGetAll } from 'src/api/endpoints/catalogue/catalogue'
import { useCentreModules } from 'src/centre/useCentre'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { Split } from 'src/components/SplitList.styles'
import { StackCard } from 'src/components/StackCard'
import { useItemDialog } from 'src/components/useItemDialog'

import { ActivityHeader } from './ActivityHeader'
import { ActivityList } from './ActivityList'
import { CATALOGUE_PAGE_SIZE } from './catalogue.format'
import { CatalogueEmpty } from './CatalogueEmpty'
import { CatalogueHeader } from './CatalogueHeader'
import { CatalogueLoadError } from './CatalogueLoadError'
import { NewActivityDialog } from './NewActivityDialog'
import { SportsSkeleton } from './SportsSkeleton'
import { useActivityArchive } from './useActivityArchive'

import type { UseQueryResult } from '@tanstack/react-query'
import type { ActivityDto } from 'src/api/model'

type SportsContentProps = { activities: UseQueryResult<ActivitiesGetAllQueryResult, unknown> }

const SportsContent = ({ activities }: SportsContentProps) => {
  const { t } = useTranslation()
  const { passes, checkIn } = useCentreModules()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const nameDialog = useItemDialog<ActivityDto>()
  const archiveToggle = useActivityArchive()

  if (activities.isPending) return null
  if (activities.isError)
    return (
      <CatalogueLoadError
        retrying={activities.isFetching}
        onRetry={() => {
          void activities.refetch()
        }}
      />
    )

  const all = activities.data.data
  const active = all.filter((activity) => activity.archivedAt === null)
  const archived = all.filter((activity) => activity.archivedAt !== null)
  const selected = all.find((activity) => activity.id === selectedId) ?? active[0] ?? archived[0]
  const select = (created: ActivityDto) => {
    setSelectedId(created.id)
  }

  if (!selected) return <CatalogueEmpty onCreated={select} />

  return (
    <>
      <CatalogueHeader
        summary={t('catalogue.activityCount', { count: active.length })}
        onNew={() => {
          nameDialog.show(null)
        }}
      />
      <Split>
        <ActivityList activities={active} archived={archived} selectedId={selected.id} onSelect={setSelectedId} />
        <StackCard component="section" aria-label={selected.name}>
          <ActivityHeader
            activity={selected}
            onEdit={() => {
              nameDialog.show(selected)
            }}
            onArchiveToggle={() => {
              setSelectedId(selected.id)
              archiveToggle(selected)
            }}
          />
          <Typography variant="caption" component="p">
            {t(passes && checkIn ? 'catalogue.sportsOnly.caption' : 'catalogue.sportsOnly.captionNoEntries')}
          </Typography>
        </StackCard>
      </Split>
      <NewActivityDialog
        open={nameDialog.open}
        editing={nameDialog.item ?? undefined}
        onClose={nameDialog.close}
        onCreated={select}
      />
    </>
  )
}

// G-CM14: screen-admin-resources with Rezervace off. The centre's sports and nothing a booking needs: no courts, no
// add-ons, no "Rezervuje se". What they stored stays, for the day Rezervace comes back.
export const SportsCatalogue = () => {
  const activities = useActivitiesGetAll({ includeArchived: true, pageSize: CATALOGUE_PAGE_SIZE })
  return (
    <LoadSwap loading={activities.isPending} skeleton={<SportsSkeleton />}>
      <SportsContent activities={activities} />
    </LoadSwap>
  )
}
