import { useTranslation } from 'react-i18next'

import { CourtIcon } from 'src/components/icons/icons'
import { AppSelect } from 'src/components/select/AppSelect'

import { ScopeBar } from './OpeningHoursView.styles'

import type { AppSelectOption } from 'src/components/select/selectOption'

type ScopeSelectProps = { value: string; options: readonly AppSelectOption[]; onChange: (scope: string) => void }

// Mockup .select-btn: whose weekly hours are shown, "Celé centrum" or one court (owner rule: an open list is a
// dropdown).
export const ScopeSelect = ({ value, options, onChange }: ScopeSelectProps) => {
  const { t } = useTranslation()
  return (
    <ScopeBar>
      <AppSelect
        label={t('openingHours.scope.label')}
        sheetTitle={t('openingHours.scope.label')}
        icon={<CourtIcon />}
        value={value}
        options={options}
        onChange={onChange}
      />
    </ScopeBar>
  )
}
