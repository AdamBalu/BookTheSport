import { useTranslation } from 'react-i18next'

import { useActivitiesUpdate } from 'src/api/endpoints/catalogue/catalogue'
import { describeSaveError } from 'src/components/fieldSave/describeSaveError'
import { AutosaveSwitchRow } from 'src/components/form/AutosaveSwitchRow'
import { ListSurface } from 'src/components/ListSurface.styles'
import { SectionCard } from 'src/components/SectionCard'

import { useCatalogueRefresh } from './useCatalogueRefresh'

import type { ActivityDto } from 'src/api/model'

// G-V12 "Rezervuje se": the switch saves by itself. Off is refused while the sport has courts (the X's tooltip says so),
// so the caption reads what is saved, not the switch.
export const BookableCard = ({ activity }: { activity: ActivityDto }) => {
  const { t } = useTranslation()
  const refresh = useCatalogueRefresh()
  const update = useActivitiesUpdate()
  return (
    <SectionCard title={t('catalogue.bookable.title')}>
      <ListSurface>
        <AutosaveSwitchRow
          label={t('catalogue.bookable.label')}
          caption={t(activity.bookable ? 'catalogue.bookable.on' : 'catalogue.bookable.off')}
          initial={activity.bookable}
          describe={(error) => describeSaveError(t, error)}
          save={(bookable) =>
            update.mutateAsync({ activityId: activity.id, data: { bookable } }).finally(() => {
              refresh({ activityIds: [activity.id] })
            })
          }
        />
      </ListSurface>
    </SectionCard>
  )
}
