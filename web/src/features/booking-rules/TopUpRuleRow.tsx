import { useId } from 'react'
import { useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { ErrorText } from 'src/components/form/FormTextField.styles'
import { AppSelect } from 'src/components/select/AppSelect'

import { AutosaveCell } from './AutosaveCell'
import { RuleControls, RuleLine } from './BookingRulesView.styles'

import type { RulesForm } from './useRulesForm'
import type { Currency, TopUpRuleMode } from 'src/api/model'

const MODES: readonly TopUpRuleMode[] = ['off', 'first_booking', 'every_booking']

// The amount a rule turned on starts with while none was set: a working value, never 0 (plan §1).
const STARTING_AMOUNT: Record<Currency, number> = { CZK: 50_000, EUR: 2_000 }

// Plan §1, in "Další pravidla": credit before booking online. The mode is a dropdown that saves when picked (turning it
// on with no amount saves the starting one); the amount saves on its own and is dimmed while the rule is off.
export const TopUpRuleRow = ({ form }: { form: RulesForm }) => {
  const { t } = useTranslation()
  const { currency } = useCentre()
  const id = useId()
  const { control, setValue, formState } = form.methods
  const mode = useWatch({ control, name: 'topUpMode' })
  const autosave = useFieldAutosave<TopUpRuleMode>({
    initial: form.saver.saved().body.topUpRule.mode,
    save: (next) =>
      form.saver.apply((state) => {
        const saved = state.body.topUpRule.amountMinor
        const amountMinor = next !== 'off' && saved === 0 ? STARTING_AMOUNT[currency] : saved
        return { ...state, body: { ...state.body, topUpRule: { mode: next, amountMinor } } }
      }),
    describe: form.saver.describe,
  })
  const off = mode === 'off' && formState.errors.topUpAmount === undefined
  const amountError = formState.errors.topUpAmount?.message
  return (
    <>
      <RuleLine>
        <div>
          <Typography variant="subtitle1">{t('bookingRules.topUp.label')}</Typography>
          <Typography variant="caption" component="p">
            {t(`bookingRules.topUp.caption.${mode}`)}
          </Typography>
        </div>
        <RuleControls>
          <FieldSaveAnchor>
            <AppSelect
              field
              label={t('bookingRules.topUp.modeLabel')}
              sheetTitle={t('bookingRules.topUp.label')}
              value={mode}
              options={MODES.map((value) => ({ value, label: t(`bookingRules.topUp.mode.${value}`) }))}
              onChange={(next) => {
                setValue('topUpMode', next)
                const amount = form.format.money.parse(form.methods.getValues('topUpAmount'))
                if (next !== 'off' && amount === 0)
                  setValue('topUpAmount', form.format.money.format(STARTING_AMOUNT[currency]))
                autosave.commit(next)
              }}
            />
            <FieldSaveStatus
              place="cell"
              status={autosave.status}
              onAction={() => {
                runFieldSaveAction(autosave.status, { retry: autosave.retry, fix: () => undefined })
              }}
            />
          </FieldSaveAnchor>
          <AutosaveCell
            form={form}
            name="topUpAmount"
            label={t('bookingRules.topUp.cellLabel')}
            codec={form.format.money}
            read={(body) => body.topUpRule.amountMinor}
            write={(body, amountMinor) => ({ ...body, topUpRule: { ...body.topUpRule, amountMinor } })}
            centered={false}
            disabled={off}
            errorId={`${id}-amount`}
          />
        </RuleControls>
      </RuleLine>
      {amountError && <ErrorText id={`${id}-amount`}>{t(amountError)}</ErrorText>}
    </>
  )
}
