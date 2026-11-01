import { useTranslation } from 'react-i18next'
import { IconButton } from '@mui/material'

import { useCurrencySign, useMoney } from 'src/centre/useMoney'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { useAutosaveText } from 'src/components/fieldSave/useAutosaveText'
import { AutosaveInput } from 'src/components/form/AutosaveInput'
import { CloseIcon } from 'src/components/icons/icons'

import { amountSchema } from './creditSettings.schema'
import { AmountRow, SaveSlot } from './CreditSettings.styles'
import { useAmountText, useAmountTooLarge } from './useAmountText'

import type { FieldSaveError } from 'src/components/fieldSave/fieldSave'

type PresetRowProps = {
  // What the api holds for this row; null while a new row has no valid amount yet.
  minor: number | null
  taken: (minor: number) => boolean
  save: (minor: number) => Promise<unknown>
  describe: (error: unknown) => FieldSaveError
  onRemove: () => void
}

// One of "Nabízené částky" (G-KC7): saved once it holds a valid amount that isn't there already.
export const PresetRow = ({ minor, taken, save, describe, onRemove }: PresetRowProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const unit = useCurrencySign()
  const format = useAmountText()
  const tooLarge = useAmountTooLarge()
  const field = useAutosaveText<number>({
    initial: minor === null ? '' : format(minor),
    schema: amountSchema('creditSettings.presets.required', tooLarge, (value) =>
      taken(value) ? 'creditSettings.presets.repeated' : null,
    ),
    format,
    save,
    describe,
  })
  return (
    <AmountRow>
      <AutosaveInput
        className="tnum"
        label={t('creditSettings.presets.amount')}
        number={{ kind: 'whole', unit }}
        field={field}
      />
      <IconButton
        aria-label={
          minor === null
            ? t('creditSettings.presets.removeEmpty')
            : t('creditSettings.presets.remove', { amount: money(minor) })
        }
        onClick={onRemove}
      >
        <CloseIcon />
      </IconButton>
      <SaveSlot>
        <FieldSaveStatus place="cell" status={field.status} onAction={field.onAction} />
      </SaveSlot>
    </AmountRow>
  )
}
