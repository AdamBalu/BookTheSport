import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { ShieldIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { SectionCard } from 'src/components/SectionCard'

import { GrowText, PayLaterRow } from './BookingRulesView.styles'
import { PayLaterListRow } from './PayLaterListRow'

import type { RulesForm } from './useRulesForm'
import type { AppSelectOption } from 'src/components/select/selectOption'

type PayLaterCardProps = {
  form: RulesForm
  activityOptions: readonly AppSelectOption[]
  groupOptions: readonly AppSelectOption[]
  trustedProfileCount: number
}

// "Platba později" (BKG-5): pay at the desk per sport and per group, each list edited in its dialog and saved on
// "Použít" (G27); trusted customers are flagged on the customer card, so their row only counts them.
export const PayLaterCard = ({ form, activityOptions, groupOptions, trustedProfileCount }: PayLaterCardProps) => {
  const { t } = useTranslation()
  return (
    <SectionCard title={t('bookingRules.payLater.title')}>
      <Typography variant="caption">{t('bookingRules.payLater.caption')}</Typography>
      <ListSurface>
        <PayLaterListRow form={form} kind="activities" options={activityOptions} />
        <PayLaterListRow form={form} kind="groups" options={groupOptions} />
        <PayLaterRow>
          <ShieldIcon />
          <GrowText component="div">
            <Typography variant="subtitle1">{t('bookingRules.payLater.trusted.title')}</Typography>
            <Typography variant="caption" component="p">
              {t('bookingRules.payLater.trusted.caption', { count: trustedProfileCount })}
            </Typography>
          </GrowText>
        </PayLaterRow>
      </ListSurface>
    </SectionCard>
  )
}
