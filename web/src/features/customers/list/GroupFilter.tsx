import { useTranslation } from 'react-i18next'

import { GroupIcon } from 'src/components/icons/icons'
import { AppSelect } from 'src/components/select/AppSelect'

import type { FilterGroup } from './useFilterGroups'

const ALL_GROUPS = 'all'

type GroupFilterProps = {
  groups: FilterGroup[]
  value: string | null
  onChange: (groupId: string | null) => void
}

// Mockup .select-btn "Všichni": no filter, then the groups in their order (an open list, so a dropdown).
export const GroupFilter = ({ groups, value, onChange }: GroupFilterProps) => {
  const { t } = useTranslation()
  return (
    <AppSelect
      label={t('customersList.group.label')}
      sheetTitle={t('customersList.group.label')}
      icon={<GroupIcon />}
      value={value ?? ALL_GROUPS}
      options={[
        { value: ALL_GROUPS, label: t('customersList.group.all') },
        ...groups.map((group) => ({ value: group.id, label: group.name })),
      ]}
      onChange={(next) => {
        onChange(next === ALL_GROUPS ? null : next)
      }}
    />
  )
}
