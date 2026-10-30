import { useId } from 'react'
import { type Control, type FieldErrors, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { ErrorText } from 'src/components/form/FormTextField.styles'
import { SectionCard } from 'src/components/SectionCard'
import { StatusBadge } from 'src/components/StatusBadge'

import { parseWhole } from './bookingRules.format'
import { RuleRow } from './BookingRulesView.styles'
import { RuleCell } from './RuleCell'
import { useRulesFormat } from './useRulesFormat'

import type { BookingRulesValues } from './bookingRules.schema'

type LateCancelCardProps = { control: Control<BookingRulesValues>; errors: FieldErrors<BookingRulesValues> }

// "Opakovaná pozdní storna" (BKG-7): N late cancels or no-shows within the period, then a deposit; a count of 0 turns
// the rule off ("Vypnuto"), dims the period and the deposit and keeps their values (G29).
export const LateCancelCard = ({ control, errors }: LateCancelCardProps) => {
  const { t } = useTranslation()
  const format = useRulesFormat()
  const id = useId()
  const off = parseWhole(useWatch({ control, name: 'count' })) === 0
  const message = (field: 'count' | 'periodDays' | 'deposit') => {
    const key = errors[field]?.message
    return key && <ErrorText id={`${id}-${field}`}>{t(key)}</ErrorText>
  }

  return (
    <SectionCard
      title={t('bookingRules.lateCancel.title')}
      aside={off && <StatusBadge tone="neutral">{t('bookingRules.lateCancel.off')}</StatusBadge>}
    >
      <RuleRow columns="value">
        <div>
          <Typography variant="subtitle1">{t('bookingRules.lateCancel.count')}</Typography>
          {off && (
            <Typography variant="caption" component="p">
              {t('bookingRules.lateCancel.offHint')}
            </Typography>
          )}
        </div>
        <RuleCell
          control={control}
          name="count"
          label={t('bookingRules.lateCancel.countLabel')}
          codec={format.count}
          errorId={`${id}-count`}
        />
      </RuleRow>
      {message('count')}
      <RuleRow columns="value" off={off} aria-disabled={off || undefined}>
        <Typography variant="subtitle1">{t('bookingRules.lateCancel.period')}</Typography>
        <RuleCell
          control={control}
          name="periodDays"
          label={t('bookingRules.lateCancel.periodLabel')}
          codec={format.days}
          disabled={off}
          errorId={`${id}-periodDays`}
        />
      </RuleRow>
      {message('periodDays')}
      <RuleRow columns="wide" off={off} aria-disabled={off || undefined}>
        <Typography variant="subtitle1">{t('bookingRules.lateCancel.deposit')}</Typography>
        <RuleCell
          control={control}
          name="deposit"
          label={t('bookingRules.lateCancel.depositLabel')}
          codec={format.money}
          centered={false}
          disabled={off}
          errorId={`${id}-deposit`}
        />
      </RuleRow>
      {message('deposit')}
    </SectionCard>
  )
}
