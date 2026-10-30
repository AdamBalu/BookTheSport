import { type MouseEvent, useId, useRef, useState } from 'react'
import {
  type Control,
  type FieldErrors,
  useFieldArray,
  type UseFormClearErrors,
  type UseFormGetValues,
  useWatch,
} from 'react-hook-form'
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
  clearErrors: UseFormClearErrors<BookingRulesValues>
}

const ROW = 'data-tier-row'

// "Storno poplatky" (BKG-6, G28): "less than N h before the start costs N %", longest threshold first and re-sorted
// on blur; "Přidat stupeň" adds an empty row before the fixed "Nedostavil se"; a centre without tiers says so.
export const TierRows = ({ control, errors, getValues, clearErrors }: TierRowsProps) => {
  const { t } = useTranslation()
  const format = useRulesFormat()
  const errorId = useId()
  const [added, setAdded] = useState(0)
  const addRef = useRef<HTMLButtonElement>(null)
  const { fields, append, remove, replace } = useFieldArray({ control, name: 'tiers' })
  const typed = useWatch({ control, name: 'tiers' })
  // One line under the rows (G28): the first row's message, else the no-show cell's.
  const problem =
    fields
      .map((_, index) => errors.tiers?.[index]?.beforeStart?.message ?? errors.tiers?.[index]?.fee?.message)
      .find((message) => message !== undefined) ?? errors.noShowFee?.message
  const resort = () => {
    const tiers = getValues('tiers')
    const sorted = sortedTiers(tiers, format)
    if (sorted.every((tier, index) => tier.key === tiers[index]?.key)) return
    // Messages are kept by position; after a move they would ring the wrong rows, so they go until the next save.
    clearErrors('tiers')
    replace(sorted)
  }
  // The removed row's focus goes to the next row's threshold (its DOM node is kept, the rows are keyed), else to
  // "Přidat stupeň", else to the row above.
  const removeRow = (index: number, event: MouseEvent<HTMLButtonElement>) => {
    const row = event.currentTarget.closest(`[${ROW}]`)
    const next = row?.nextElementSibling?.hasAttribute(ROW) ? row.nextElementSibling : null
    const previous = row?.previousElementSibling?.hasAttribute(ROW) ? row.previousElementSibling : null
    remove(index)
    const target = next?.querySelector('input') ?? addRef.current ?? previous?.querySelector('input')
    target?.focus()
  }

  return (
    <SectionCard
      title={t('bookingRules.tiers.title')}
      aside={
        fields.length < bookingRulesSaveBodyCancellationTiersMax && (
          <Button
            ref={addRef}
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
      {fields.map((field, index) => {
        const row = { row: index + 1 }
        const threshold = typed[index]?.beforeStart.trim() ?? ''
        return (
          <RuleRow key={field.key} columns="tier" {...{ [ROW]: '' }}>
            <Typography variant="subtitle1">{t('bookingRules.tiers.late')}</Typography>
            <RuleCell
              control={control}
              name={`tiers.${String(index)}.beforeStart` as `tiers.${number}.beforeStart`}
              label={t(`bookingRules.tiers.thresholdLabel.${field.unit}`, row)}
              codec={format.threshold(field.unit)}
              placeholder={t(`bookingRules.unitShort.${field.unit}`)}
              errorId={errorId}
              onBlur={resort}
            />
            <RuleCell
              control={control}
              name={`tiers.${String(index)}.fee` as `tiers.${number}.fee`}
              label={t('bookingRules.tiers.feeLabel', row)}
              codec={format.fee(field.feeKind)}
              placeholder={field.feeKind === 'percent' ? t('bookingRules.tiers.percentShort') : undefined}
              errorId={errorId}
            />
            <IconButton
              aria-label={
                threshold === ''
                  ? t('bookingRules.tiers.removeEmpty', row)
                  : t('bookingRules.tiers.remove', { ...row, threshold })
              }
              onClick={(event) => {
                removeRow(index, event)
              }}
            >
              <CloseIcon />
            </IconButton>
          </RuleRow>
        )
      })}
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
