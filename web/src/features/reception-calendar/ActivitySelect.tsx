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

// The sport the calendar shows (mockup .select-btn "Squash"), a dropdown however few there are (owner rule).
export const ActivitySelect = ({ activities, value, onChange }: ActivitySelectProps) => {
  const { t } = useTranslation()
  return (
    <AppSelect
      label={t('receptionCalendar.activity')}
      sheetTitle={t('receptionCalendar.activity')}
      icon={<SportIcon preset={activities.find(({ id }) => id === value)?.sportPreset ?? null} />}
      value={value}
      onChange={onChange}
      options={activities.map(activityOption)}
      uncapped={activities.length <= SEARCH_THRESHOLD}
    />
  )
}
