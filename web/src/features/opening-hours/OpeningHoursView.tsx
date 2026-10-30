import { useTranslation } from 'react-i18next'
import { Button } from '@mui/material'

import { useActivitiesGetAll, useResourcesGetAll } from 'src/api/endpoints/catalogue/catalogue'
import { useCentre } from 'src/centre/useCentre'
import { AlertIcon } from 'src/components/icons/icons'
import { SectionColumn } from 'src/components/SectionColumn'
import { StateView } from 'src/components/StateView'
import { centreToday } from 'src/utils/localTime'

import { ClosuresCard } from './ClosuresCard'
import { ExceptionsCard } from './ExceptionsCard'
import { LIST_PAGE_SIZE } from './openingHours.constants'
import { courtsOf } from './openingHours.format'
import { OpeningHoursSkeleton } from './OpeningHoursSkeleton'
import { ScheduleEditor } from './ScheduleEditor'

// Archived courts and sports too: an exception or closure may still name one.
const CATALOGUE_PARAMS = { pageSize: LIST_PAGE_SIZE, includeArchived: true }

// screen-admin-opening-hours: the weekly hours of the centre or one court, the exceptions and the court closures.
export const OpeningHoursView = () => {
  const { t } = useTranslation()
  const today = centreToday(useCentre().timezone)
  const resources = useResourcesGetAll(CATALOGUE_PARAMS)
  const activities = useActivitiesGetAll(CATALOGUE_PARAMS)

  if (resources.isPending || activities.isPending) return <OpeningHoursSkeleton />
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
