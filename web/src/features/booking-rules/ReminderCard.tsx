import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { SectionCard } from 'src/components/SectionCard'

import { AutosaveCell } from './AutosaveCell'
import { ReminderRow } from './BookingRulesView.styles'

import type { RulesForm } from './useRulesForm'

// G-N1 "Připomenutí": how long before a booking its reminder goes out, in whole hours; 0 sends none.
export const ReminderCard = ({ form }: { form: RulesForm }) => {
  const { t } = useTranslation()
  return (
    <SectionCard title={t('bookingRules.reminder.title')}>
      <ReminderRow columns="reminder">
        <Typography variant="subtitle1">{t('bookingRules.reminder.label')}</Typography>
        <AutosaveCell
          form={form}
          name="reminderLeadHours"
          label={t('bookingRules.reminder.cellLabel')}
          codec={form.format.hoursBefore}
          centered={false}
          read={(body) => body.reminderLeadHours}
          write={(body, reminderLeadHours) => ({ ...body, reminderLeadHours })}
        />
      </ReminderRow>
      <Typography variant="caption" component="p">
        {t('bookingRules.reminder.caption')}
      </Typography>
    </SectionCard>
  )
}
