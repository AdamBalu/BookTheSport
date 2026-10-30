import { useTranslation } from 'react-i18next'

import { CourtIcon } from 'src/components/icons/icons'
import { AppSelect } from 'src/components/select/AppSelect'
import { OptionAttributes } from 'src/components/select/OptionAttributes'
import { useCourtAttributes } from 'src/components/select/useCourtAttributes'

import type { CalendarCourtDto } from 'src/api/model'

type ResourceSelectProps = {
  courts: readonly CalendarCourtDto[]
  value: string
  onChange: (resourceId: string) => void
}

// The week's court (G-R10): the activity's courts with their attribute icons.
export const ResourceSelect = ({ courts, value, onChange }: ResourceSelectProps) => {
  const { t } = useTranslation()
  const attributesOf = useCourtAttributes()
  return (
    <AppSelect
      label={t('receptionCalendar.resource')}
      sheetTitle={t('receptionCalendar.resource')}
      icon={<CourtIcon />}
      value={value}
      onChange={onChange}
      options={courts.map((court) => ({
        value: court.id,
        label: court.name,
        adornment: <OptionAttributes items={attributesOf(court)} />,
      }))}
    />
  )
}
