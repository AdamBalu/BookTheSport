import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCurrencySign } from 'src/centre/useMoney'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { useAutosaveText } from 'src/components/fieldSave/useAutosaveText'
import { AutosaveInput } from 'src/components/form/AutosaveInput'

import { amountSchema } from './creditSettings.schema'
import { LabelledRow, SaveSlot } from './CreditSettings.styles'
import { useAmountText, useAmountTooLarge } from './useAmountText'
import { useCreditSettingsSave } from './useCreditSettingsSave'

type BoundProps = {
  label: string
  unit: string
  field: ReturnType<typeof useAutosaveText<number>>
}

const Bound = ({ label, unit, field }: BoundProps) => (
  <LabelledRow>
    <Typography variant="subtitle1" component="p">
      {label}
    </Typography>
    <AutosaveInput className="tnum" label={label} number={{ kind: 'whole', unit }} field={field} />
    <SaveSlot>
      <FieldSaveStatus place="cell" status={field.status} onAction={field.onAction} />
    </SaveSlot>
  </LabelledRow>
)

// "Nejnižší" and "Nejvyšší částka" (G-KC7). Each judges itself against what the api last answered for the other, so a
// limit refused because of the other one goes through once the other has moved.
export const CustomRange = ({ minMinor, maxMinor }: { minMinor: number; maxMinor: number }) => {
  const { t } = useTranslation()
  const unit = useCurrencySign()
  const format = useAmountText()
  const tooLarge = useAmountTooLarge()
  const { save, describe } = useCreditSettingsSave()
  const held = useRef({ min: minMinor, max: maxMinor })
  const fields = useRef<{ retryMin: () => void; retryMax: () => void } | null>(null)
  const saved = async (change: { customMinMinor: number } | { customMaxMinor: number }) => {
    const settings = await save(change)
    held.current = {
      min: settings.customMinMinor ?? held.current.min,
      max: settings.customMaxMinor ?? held.current.max,
    }
    if ('customMinMinor' in change) fields.current?.retryMax()
    else fields.current?.retryMin()
  }
  const min = useAutosaveText<number>({
    initial: format(minMinor),
    schema: amountSchema('creditSettings.range.required', tooLarge, (value) =>
      value > held.current.max ? 'creditSettings.range.minAboveMax' : null,
    ),
    format,
    save: (customMinMinor) => saved({ customMinMinor }),
    describe,
  })
  const max = useAutosaveText<number>({
    initial: format(maxMinor),
    schema: amountSchema('creditSettings.range.required', tooLarge, (value) =>
      value < held.current.min ? 'creditSettings.range.maxBelowMin' : null,
    ),
    format,
    save: (customMaxMinor) => saved({ customMaxMinor }),
    describe,
  })
  fields.current = {
    retryMin: () => {
      if (min.invalid) min.retry()
    },
    retryMax: () => {
      if (max.invalid) max.retry()
    },
  }
  return (
    <>
      <Bound label={t('creditSettings.range.min')} unit={unit} field={min} />
      <Bound label={t('creditSettings.range.max')} unit={unit} field={max} />
    </>
  )
}
