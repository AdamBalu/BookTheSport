import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { ColumnsGrid } from 'src/components/ColumnsGrid'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { SectionColumn } from 'src/components/SectionColumn'

import { CheckInCard } from './CheckInCard'
import { MoreRules } from './MoreRules'
import { PayLaterCard } from './PayLaterCard'
import { RefundTargetCard } from './RefundTargetCard'
import { TierRows } from './TierRows'
import { useRulesForm } from './useRulesForm'

import type { BookingRulesDto } from 'src/api/model'
import type { AppSelectOption } from 'src/components/select/selectOption'

type BookingRulesFormProps = {
  rules: BookingRulesDto
  activityOptions: readonly AppSelectOption[]
  groupOptions: readonly AppSelectOption[]
}

// screen-admin-booking-rules (BKG-4–7, BKG-13, XC-12, AS1–AS5): every value saves on its own when it is committed,
// with its status after it; there is no page-wide save, dirty badge or save toast. The essentials come first; the
// rules a centre seldom changes wait in "Další pravidla" (plan §3).
export const BookingRulesForm = ({ rules, activityOptions, groupOptions }: BookingRulesFormProps) => {
  const { t } = useTranslation()
  const form = useRulesForm(rules)

  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('bookingRules.title')}</Typography>
          <Typography variant="caption" component="p">
            {t('bookingRules.caption')}
          </Typography>
        </TitleBlock>
      </PageHeader>
      <ColumnsGrid>
        <SectionColumn>
          <PayLaterCard
            form={form}
            activityOptions={activityOptions}
            groupOptions={groupOptions}
            trustedProfileCount={rules.payLater.trustedProfileCount}
          />
          <CheckInCard form={form} kiosks={rules.checkIn.kiosks} offBlocked={rules.checkIn.offBlockedByBenefit} />
        </SectionColumn>
        <SectionColumn>
          <TierRows form={form} />
          <RefundTargetCard form={form} refundTargets={rules.cancellation.refundTargets} />
        </SectionColumn>
      </ColumnsGrid>
      <MoreRules form={form} groupOptions={groupOptions} creditOn={rules.topUpRule.available} />
    </>
  )
}
