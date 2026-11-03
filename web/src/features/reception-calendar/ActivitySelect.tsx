import { useTranslation } from 'react-i18next'

import { activityOption } from 'src/components/icons/activityOption'
import { SportIcon } from 'src/components/icons/SportIcon'
import { AppSelect } from 'src/components/select/AppSelect'
import { SEARCH_THRESHOLD } from 'src/components/select/selectOption'

import type { ReceptionActivityDto } from 'src/api/model'

type ActivitySelectProps = {
  activities: readonly ReceptionActivityDto[]
  value: string
  onChange: (activityId: string) => void
}

// The sport the calendar shows (mockup .select-btn "Squash"), a dropdown however few there are (owner rule). An archived
// one is listed last for its past days (breaker S1), marked so.
export const ActivitySelect = ({ activities, value, onChange }: ActivitySelectProps) => {
  const { t } = useTranslation()
  return (
    <AppSelect
      label={t('receptionCalendar.activity')}
      sheetTitle={t('receptionCalendar.activity')}
      icon={<SportIcon preset={activities.find(({ id }) => id === value)?.sportPreset ?? null} />}
      value={value}
      onChange={onChange}
      options={activities.map((activity) => {
        const option = activityOption(activity)
        return activity.archived
          ? { ...option, label: t('receptionCalendar.archivedActivity', { name: activity.name }) }
          : option
      })}
      uncapped={activities.length <= SEARCH_THRESHOLD}
    />
  )
}
