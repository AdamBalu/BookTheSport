import { type MouseEvent, useId, useRef, useState } from 'react'
import { useFieldArray } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { bookingRulesSaveBodyCancellationTiersMax } from 'src/api/zod/booking-rules/booking-rules.zod'
import { Button } from 'src/components/Button'
import { CaptionError } from 'src/components/CaptionError'
import { AlertIcon, PlusIcon } from 'src/components/icons/icons'
import { SectionCard } from 'src/components/SectionCard'

import { AutosaveCell } from './AutosaveCell'
import { savedTier, withoutTier } from './bookingRules.saved'
import { sortedTiers } from './bookingRules.schema'
import { NoThreshold, RuleRow, TierHead } from './BookingRulesView.styles'
import { TIER_ROW, TierRow } from './TierRow'

import type { RulesForm } from './useRulesForm'

// "Storno poplatky" (BKG-6, G28, AS4, AS5): "less than N h before the start costs N %", longest threshold first and
// re-sorted on blur; each row saves on its own, "Odebrat stupeň" saves the list without it; "Přidat stupeň" adds an
// empty row before the fixed no-show row; a centre without tiers says so.
export const TierRows = ({ form }: { form: RulesForm }) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { control, getValues, clearErrors, formState } = form.methods
  const { errors } = formState
  const errorId = useId()
  const [added, setAdded] = useState(0)
  const addRef = useRef<HTMLButtonElement>(null)
  const { fields, append, remove, replace, insert } = useFieldArray({ control, name: 'tiers' })
  // One line under the rows (G28): the first row's message, else the no-show cell's.
  const problem =
    fields
      .map((_, index) => errors.tiers?.[index]?.beforeStart?.message ?? errors.tiers?.[index]?.fee?.message)
      .find((message) => message !== undefined) ?? errors.noShowFee?.message
  const resort = () => {
    const tiers = getValues('tiers')
    const sorted = sortedTiers(tiers, form.format)
    if (sorted.every((tier, index) => tier.key === tiers[index]?.key)) return
    // Messages are kept by position; after a move they would ring the wrong rows, so they go until the next commit.
    clearErrors('tiers')
    replace(sorted)
  }
  // The removed row's focus goes to the next row's threshold (its DOM node is kept, the rows are keyed), else to
  // "Přidat stupeň", else to the row above. A saved row is saved away; if that fails, it comes back with a toast.
  const removeRow = (index: number, event: MouseEvent<HTMLButtonElement>) => {
    const row = event.currentTarget.closest(`[${TIER_ROW}]`)
    const next = row?.nextElementSibling?.hasAttribute(TIER_ROW) ? row.nextElementSibling : null
    const previous = row?.previousElementSibling?.hasAttribute(TIER_ROW) ? row.previousElementSibling : null
    const removed = getValues(`tiers.${String(index)}` as `tiers.${number}`)
    remove(index)
    const target = next?.querySelector('input') ?? addRef.current ?? previous?.querySelector('input')
    target?.focus()
    // A filled new row may have a save queued; removing it is saved too, after that one (a no-op save writes nothing).
    const filled = removed.beforeStart.trim() !== '' && removed.fee.trim() !== ''
    if (savedTier(form.saver.saved(), removed.key) === null && !filled) return
    form.saver
      .apply((state) => withoutTier(state, removed.key))
      .catch((error: unknown) => {
        insert(Math.min(index, getValues('tiers').length), removed)
        enqueueSnackbar(form.saver.describe(error).message, { variant: 'error' })
      })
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
      {fields.map((field, index) => (
        <TierRow
          key={field.key}
          form={form}
          tier={field}
          index={index}
          errorId={errorId}
          onResort={resort}
          onRemove={(event) => {
            removeRow(index, event)
          }}
        />
      ))}
      {problem && (
        <CaptionError id={errorId} role="alert">
          <AlertIcon />
          {t(problem)}
        </CaptionError>
      )}
      <RuleRow columns="tier">
        <Typography variant="subtitle1">{t('bookingRules.tiers.noShow')}</Typography>
        <NoThreshold aria-hidden>—</NoThreshold>
        <AutosaveCell
          form={form}
          name="noShowFee"
          label={t('bookingRules.tiers.noShowLabel')}
          codec={form.format.fee(getValues('noShowFeeKind'))}
          read={(body) => body.cancellation.noShow.feeValue}
          write={(body, feeValue) => ({
            ...body,
            cancellation: { ...body.cancellation, noShow: { ...body.cancellation.noShow, feeValue } },
          })}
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
