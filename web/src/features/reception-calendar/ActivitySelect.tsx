import { useTranslation } from 'react-i18next'

import { CourtIcon } from 'src/components/icons/icons'
import { AppSelect } from 'src/components/select/AppSelect'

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
      icon={<CourtIcon />}
      value={value}
      onChange={onChange}
      options={activities.map((activity) => ({ value: activity.id, label: activity.name }))}
    />
  )
}
