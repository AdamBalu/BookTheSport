import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { ColumnsGrid } from 'src/components/ColumnsGrid'
import { ErrorText } from 'src/components/form/FormTextField.styles'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { SectionCard } from 'src/components/SectionCard'
import { SectionColumn } from 'src/components/SectionColumn'

import { AutosaveCell } from './AutosaveCell'
import { RuleRow } from './BookingRulesView.styles'
import { CheckInCard } from './CheckInCard'
import { CourtLimitCard } from './CourtLimitCard'
import { LateCancelCard } from './LateCancelCard'
import { PayLaterCard } from './PayLaterCard'
import { RefundTargetCard } from './RefundTargetCard'
import { ReminderCard } from './ReminderCard'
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
// with its status after it; there is no page-wide save, dirty badge or save toast.
export const BookingRulesForm = ({ rules, activityOptions, groupOptions }: BookingRulesFormProps) => {
  const { t } = useTranslation()
  const form = useRulesForm(rules)
  const holdErrorId = useId()
  const holdError = form.methods.formState.errors.holdMinutes?.message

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
          <SectionCard title={t('bookingRules.hold.title')}>
            <RuleRow columns="wide">
              <div>
                <Typography variant="subtitle1">{t('bookingRules.hold.label')}</Typography>
                <Typography variant="caption" component="p">
                  {t('bookingRules.hold.caption')}
                </Typography>
              </div>
              <AutosaveCell
                form={form}
                name="holdMinutes"
                label={t('bookingRules.hold.cellLabel')}
                codec={form.format.minutes}
                read={(body) => body.holdMinutes}
                write={(body, holdMinutes) => ({ ...body, holdMinutes })}
                errorId={holdErrorId}
              />
            </RuleRow>
            {holdError && <ErrorText id={holdErrorId}>{t(holdError)}</ErrorText>}
          </SectionCard>
          <ReminderCard form={form} />
          <CourtLimitCard form={form} groupOptions={groupOptions} />
          <PayLaterCard
            form={form}
            activityOptions={activityOptions}
            groupOptions={groupOptions}
            trustedProfileCount={rules.payLater.trustedProfileCount}
          />
          <CheckInCard form={form} kiosks={rules.checkIn.kiosks} offBlocked={rules.checkIn.offBlockedByBenefit} />
          <RefundTargetCard form={form} refundTargets={rules.cancellation.refundTargets} />
        </SectionColumn>
        <SectionColumn>
          <TierRows form={form} />
          <LateCancelCard form={form} />
        </SectionColumn>
      </ColumnsGrid>
    </>
  )
}
