import { useTranslation } from 'react-i18next'

import {
  type ActivitiesGetAllQueryResult,
  type ResourcesGetAllQueryResult,
  useActivitiesGetAll,
  useResourcesGetAll,
} from 'src/api/endpoints/catalogue/catalogue'
import { useCentre, useCentreModules } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { AlertIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { SectionColumn } from 'src/components/SectionColumn'
import { StateView } from 'src/components/StateView'
import { centreToday } from 'src/utils/localTime'

import { ClosuresCard } from './ClosuresCard'
import { ExceptionsCard } from './ExceptionsCard'
import { LIST_PAGE_SIZE } from './openingHours.constants'
import { courtsOf } from './openingHours.format'
import { OpeningHoursSkeleton } from './OpeningHoursSkeleton'
import { ScheduleEditor } from './ScheduleEditor'

import type { UseQueryResult } from '@tanstack/react-query'

// Archived courts and sports too: an exception or closure may still name one.
const CATALOGUE_PARAMS = { pageSize: LIST_PAGE_SIZE, includeArchived: true }
const NO_COURTS = courtsOf([], [])

// screen-admin-opening-hours: the weekly hours of the centre or one court, the exceptions and the court closures.
type OpeningHoursContentProps = {
  resources: UseQueryResult<ResourcesGetAllQueryResult, unknown>
  activities: UseQueryResult<ActivitiesGetAllQueryResult, unknown>
}

const OpeningHoursContent = ({ resources, activities }: OpeningHoursContentProps) => {
  const { t } = useTranslation()
  const today = centreToday(useCentre().timezone)

  if (resources.isPending || activities.isPending) return null
  if (resources.isError || activities.isError)
    return (
      <StateView
        inline
        tone="warning"
        icon={<AlertIcon />}
        title={t('openingHours.loadError')}
        message={t('common.error.retryLater')}
        action={
          <Button
            loading={resources.isFetching || activities.isFetching}
            onClick={() => {
              void resources.refetch()
              void activities.refetch()
            }}
          >
            {t('common.action.reload')}
          </Button>
        }
      />
    )

  const courts = courtsOf(resources.data.data, activities.data.data)
  return (
    <ScheduleEditor
      resourceChoices={courts.choices}
      aside={
        <SectionColumn>
          <ExceptionsCard courts={courts} today={today} />
          <ClosuresCard courts={courts} today={today} />
        </SectionColumn>
      }
    />
  )
}

const WithCourts = () => {
  const resources = useResourcesGetAll(CATALOGUE_PARAMS)
  const activities = useActivitiesGetAll(CATALOGUE_PARAMS)
  return (
    <LoadSwap loading={resources.isPending || activities.isPending} skeleton={<OpeningHoursSkeleton />}>
      <OpeningHoursContent resources={resources} activities={activities} />
    </LoadSwap>
  )
}

// With Rezervace off there are no courts to read or close: the centre's week and its exceptions.
const WithoutCourts = () => {
  const today = centreToday(useCentre().timezone)
  return (
    <ScheduleEditor
      resourceChoices={NO_COURTS.choices}
      aside={
        <SectionColumn>
          <ExceptionsCard courts={NO_COURTS} today={today} />
        </SectionColumn>
      }
    />
  )
}

export const OpeningHoursView = () => (useCentreModules().reservations ? <WithCourts /> : <WithoutCourts />)
