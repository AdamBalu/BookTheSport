import { useTranslation } from 'react-i18next'

import { SegmentedControl } from 'src/components/SegmentedControl'

import type { CalendarView } from './useCalendarParams'

// Den / Týden (mockup .seg): the day of all courts, or the week of one court (CAL-5).
export const ViewSwitch = ({ value, onChange }: { value: CalendarView; onChange: (view: CalendarView) => void }) => {
  const { t } = useTranslation()
  return (
    <SegmentedControl
      label={t('receptionCalendar.view')}
      value={value}
      onChange={onChange}
      options={[
        { value: 'day', label: t('receptionCalendar.day') },
        { value: 'week', label: t('receptionCalendar.week') },
      ]}
    />
  )
}
