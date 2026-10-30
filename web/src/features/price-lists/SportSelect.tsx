import { useTranslation } from 'react-i18next'

import { CourtIcon } from 'src/components/icons/icons'
import { AppSelect } from 'src/components/select/AppSelect'

import { SelectBar } from './PriceListsView.styles'

import type { ActivityDto } from 'src/api/model'

type SportSelectProps = { activities: readonly ActivityDto[]; value: string; onChange: (activityId: string) => void }

// Mockup .select-btn "Sport": whose price lists are shown (an open list, so a dropdown).
export const SportSelect = ({ activities, value, onChange }: SportSelectProps) => {
  const { t } = useTranslation()
  return (
    <SelectBar>
      <AppSelect
        label={t('priceLists.sport')}
        sheetTitle={t('priceLists.sport')}
        icon={<CourtIcon />}
        value={value}
        options={activities.map((activity) => ({ value: activity.id, label: activity.name }))}
        onChange={onChange}
      />
    </SelectBar>
  )
}
