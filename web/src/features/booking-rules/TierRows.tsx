import { useId, useState } from 'react'
import { type Control, type FieldErrors, useFieldArray, type UseFormGetValues } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Button, IconButton, Typography } from '@mui/material'

import { bookingRulesSaveBodyCancellationTiersMax } from 'src/api/zod/booking-rules/booking-rules.zod'
import { AlertIcon, CloseIcon, PlusIcon } from 'src/components/icons/icons'
import { SectionCard } from 'src/components/SectionCard'

import { sortedTiers } from './bookingRules.schema'
import { NoThreshold, RuleRow, TierError, TierHead } from './BookingRulesView.styles'
import { RuleCell } from './RuleCell'
import { useRulesFormat } from './useRulesFormat'

import type { BookingRulesValues } from './bookingRules.schema'

type TierRowsProps = {
  control: Control<BookingRulesValues>
  errors: FieldErrors<BookingRulesValues>
  getValues: UseFormGetValues<BookingRulesValues>
}

// "Storno poplatky" (BKG-6, G28): "less than N h before the start costs N %", longest threshold first and re-sorted
// on blur; "Přidat stupeň" adds an empty row before the fixed "Nedostavil se"; a centre without tiers says so.
export const TierRows = ({ control, errors, getValues }: TierRowsProps) => {
  const { t } = useTranslation()
  const format = useRulesFormat()
  const errorId = useId()
  const [added, setAdded] = useState(0)
  const { fields, append, remove, replace } = useFieldArray({ control, name: 'tiers' })
  // One line under the rows (G28): the first row's message, else the no-show cell's.
  const problem =
    fields
      .map((_, index) => errors.tiers?.[index]?.beforeStart?.message ?? errors.tiers?.[index]?.fee?.message)
      .find((message) => message !== undefined) ?? errors.noShowFee?.message
  const resort = () => {
    const tiers = getValues('tiers')
    const sorted = sortedTiers(tiers)
    if (sorted.some((tier, index) => tier.key !== tiers[index]?.key)) replace(sorted)
  }

  return (
    <SectionCard
      title={t('bookingRules.tiers.title')}
      aside={
        fields.length < bookingRulesSaveBodyCancellationTiersMax && (
          <Button
            variant="text"
            size="small"
            startIcon={<PlusIcon />}
            onClick={() => {
              append(
                { key: `new-${String(added)}`, beforeStart: '', unit: 'hours', feeKind: 'percent', fee: '' },
                { focusName: `tiers.${String(fields.length)}.beforeStart` },
              )
              setAdded(added + 1)
            }}
          >
            {t('bookingRules.tiers.add')}
          </Button>
        )
      }
    >
      <TierHead columns="tier" aria-hidden>
        <span>{t('bookingRules.tiers.kind')}</span>
        <span>{t('bookingRules.tiers.lessThan')}</span>
        <span>{t('bookingRules.tiers.fee')}</span>
        <span />
      </TierHead>
      {fields.length === 0 && (
        <Typography variant="caption" component="p">
          {t('bookingRules.tiers.empty')}
        </Typography>
      )}
      {fields.map((field, index) => (
        <RuleRow key={field.key} columns="tier">
          <Typography variant="subtitle1">{t('bookingRules.tiers.late')}</Typography>
          <RuleCell
            control={control}
            name={`tiers.${String(index)}.beforeStart` as `tiers.${number}.beforeStart`}
            label={t('bookingRules.tiers.thresholdLabel')}
            codec={format.threshold(field.unit)}
            placeholder={t(`bookingRules.unitShort.${field.unit}`)}
            errorId={errorId}
            onBlur={resort}
          />
          <RuleCell
            control={control}
            name={`tiers.${String(index)}.fee` as `tiers.${number}.fee`}
            label={t('bookingRules.tiers.feeLabel')}
            codec={format.fee(field.feeKind)}
            placeholder={field.feeKind === 'percent' ? t('bookingRules.tiers.percentShort') : undefined}
            errorId={errorId}
          />
          <IconButton
            aria-label={t('bookingRules.tiers.remove')}
            onClick={() => {
              remove(index)
            }}
          >
            <CloseIcon />
          </IconButton>
        </RuleRow>
      ))}
      {problem && (
        <TierError id={errorId} role="alert">
          <AlertIcon />
          {t(problem)}
        </TierError>
      )}
      <RuleRow columns="tier">
        <Typography variant="subtitle1">{t('bookingRules.tiers.noShow')}</Typography>
        <NoThreshold aria-hidden>—</NoThreshold>
        <RuleCell
          control={control}
          name="noShowFee"
          label={t('bookingRules.tiers.noShowLabel')}
          codec={format.fee(getValues('noShowFeeKind'))}
          errorId={errorId}
        />
        <span />
      </RuleRow>
      <Typography variant="caption" component="p">
        {t('bookingRules.tiers.debtNote')}
      </Typography>
      <Typography variant="caption" component="p">
        {t('bookingRules.tiers.newBookingsNote')}
      </Typography>
    </SectionCard>
  )
}
