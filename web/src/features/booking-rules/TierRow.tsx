import { useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'

import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { CloseIcon } from 'src/components/icons/icons'

import { savedTier, withTier } from './bookingRules.saved'
import { RuleRow } from './BookingRulesView.styles'
import { RuleCell } from './RuleCell'

import type { TierValues } from './bookingRules.schema'
import type { RulesForm } from './useRulesForm'
import type { FocusEvent, MouseEvent } from 'react'
import type { SaveTierDto } from 'src/api/model'

export const TIER_ROW = 'data-tier-row'

const filled = (tier: TierValues) => tier.beforeStart.trim() !== '' && tier.fee.trim() !== ''

type TierRowProps = {
  form: RulesForm
  tier: Pick<TierValues, 'key' | 'unit' | 'feeKind'>
  index: number
  errorId: string
  onResort: () => void
  onRemove: (event: MouseEvent<HTMLButtonElement>) => void
}

// One fee tier (AS4, AS5): its two cells save as one row when focus leaves the row or Enter is pressed, and only once
// both are filled and valid; a new row still being typed shows no status and saves nothing.
export const TierRow = ({ form, tier, index, errorId, onResort, onRemove }: TierRowProps) => {
  const { t } = useTranslation()
  const { control, trigger, getValues, setFocus } = form.methods
  const path = `tiers.${String(index)}` as `tiers.${number}`
  const autosave = useFieldAutosave<SaveTierDto | null>({
    initial: savedTier(form.saver.saved(), tier.key),
    save: (value) => form.saver.apply((state) => (value === null ? state : withTier(state, tier.key, value))),
    describe: form.saver.describe,
  })
  const threshold = useWatch({ control, name: `${path}.beforeStart` }).trim()
  const row = { row: index + 1 }

  const commit = async () => {
    // By key: the re-sort on the same blur may have moved the row.
    const tiers = getValues('tiers')
    const typed = tiers.find((candidate) => candidate.key === tier.key)
    if (!typed || !filled(typed)) return
    // Every filled row: a duplicate threshold rings both rows; another new row still being typed is left alone.
    const paths = tiers.flatMap((candidate, at) =>
      filled(candidate)
        ? [
            `tiers.${String(at)}.beforeStart` as `tiers.${number}.beforeStart`,
            `tiers.${String(at)}.fee` as `tiers.${number}.fee`,
          ]
        : [],
    )
    if (!(await trigger(paths))) return
    const beforeStart = form.format.threshold(typed.unit).parse(typed.beforeStart)
    const feeValue = form.format.fee(typed.feeKind).parse(typed.fee)
    if (beforeStart === null || feeValue === null) return
    autosave.commit({ beforeStart, unit: typed.unit, feeKind: typed.feeKind, feeValue })
  }
  const leave = (event: FocusEvent<HTMLDivElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
    void commit()
  }

  return (
    <RuleRow columns="tier" onBlur={leave} {...{ [TIER_ROW]: '' }}>
      <Typography variant="subtitle1">{t('bookingRules.tiers.late')}</Typography>
      <RuleCell
        control={control}
        name={`${path}.beforeStart`}
        label={t(`bookingRules.tiers.thresholdLabel.${tier.unit}`, row)}
        codec={form.format.threshold(tier.unit)}
        placeholder={t(`bookingRules.unitShort.${tier.unit}`)}
        errorId={errorId}
        onCommit={onResort}
      />
      <FieldSaveAnchor>
        <RuleCell
          control={control}
          name={`${path}.fee`}
          label={t('bookingRules.tiers.feeLabel', row)}
          codec={form.format.fee(tier.feeKind)}
          placeholder={tier.feeKind === 'percent' ? t('bookingRules.tiers.percentShort') : undefined}
          errorId={errorId}
        />
        <FieldSaveStatus
          place="cell"
          status={autosave.status}
          onAction={() => {
            runFieldSaveAction(autosave.status, {
              retry: autosave.retry,
              fix: () => {
                setFocus(`${path}.fee`)
              },
            })
          }}
        />
      </FieldSaveAnchor>
      <IconButton
        aria-label={
          threshold === ''
            ? t('bookingRules.tiers.removeEmpty', row)
            : t('bookingRules.tiers.remove', { ...row, threshold })
        }
        onClick={onRemove}
      >
        <CloseIcon />
      </IconButton>
    </RuleRow>
  )
}
