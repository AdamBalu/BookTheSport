import { useTranslation } from 'react-i18next'

import { activityOption } from 'src/components/icons/activityOption'
import { SportIcon } from 'src/components/icons/SportIcon'
import { AppSelect } from 'src/components/select/AppSelect'
import { SEARCH_THRESHOLD } from 'src/components/select/selectOption'

import type { ActivityDto } from 'src/api/model'

type SportSelectProps = { activities: readonly ActivityDto[]; value: string; onChange: (activityId: string) => void }

// Mockup .select-btn "Sport": whose price lists are shown (an open list, so a dropdown).
export const SportSelect = ({ activities, value, onChange }: SportSelectProps) => {
  const { t } = useTranslation()
  return (
    <AppSelect
      label={t('priceLists.sport')}
      sheetTitle={t('priceLists.sport')}
      icon={<SportIcon preset={activities.find(({ id }) => id === value)?.sportPreset ?? null} />}
      value={value}
      options={activities.map(activityOption)}
      uncapped={activities.length <= SEARCH_THRESHOLD}
      onChange={onChange}
    />
  )
}
